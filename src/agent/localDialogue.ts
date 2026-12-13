import { formatSpokenDate, formatSpokenTime } from "../datetime.js";
import { speakPhone } from "../phones.js";
import type { Restaurant } from "../restaurant.js";
import type { Handoff } from "../types.js";
import { speakAlternatives } from "./availability.js";
import {
  dateFromUtterance,
  extractBudget,
  extractDietary,
  extractGuestCount,
  extractLocation,
  extractOccasion,
  extractPartySize,
  extractPersonName,
  extractPhone,
  isGoodbye,
  isNo,
  isTransferRequest,
  isYes,
  mentionsCatering,
  mentionsHours,
  mentionsLocation,
  mentionsMenu,
  mentionsParking,
  mentionsReservation,
  mentionedWeekday,
  readyToBook,
  timeFromUtterance,
} from "./extract.js";
import { speakDayHours, speakDayHoursEs, speakWeekHours } from "./hours.js";
import { speakMenu } from "./menu.js";
import { catalogFrom } from "../ordering/model.js";
import { utteranceHasItem } from "../ordering/parse.js";
import { OrderTaker } from "../ordering/taker.js";

export type DialogueHost = {
  restaurant: Restaurant;
  now: Date;
  pendingHandoff: Handoff | null;
  allergyNotes: string[];
  callLanguage: "en" | "es";
  noteLanguage: (text: string, detected?: string) => void;
  callTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  setHandoff: (handoff: Handoff | null) => void;
};

type Mode = "idle" | "reservation" | "catering" | "message" | "order";
type Expecting =
  | null
  | "reservation_details"
  | "reservation_name"
  | "reservation_phone"
  | "reservation_confirm"
  | "lead_details"
  | "lead_budget"
  | "lead_contact"
  | "lead_confirm"
  | "message_body"
  | "message_contact"
  | "message_confirm";

type ReservationSlots = {
  partySize?: number;
  date?: string;
  time?: string;
  name?: string;
  phone?: string;
};

type LeadSlots = {
  occasion?: string;
  guestCount?: number;
  date?: string;
  location?: string;
  budget?: number;
  dietary?: string;
  name?: string;
  phone?: string;
  ready?: boolean;
};

type MessageSlots = {
  body?: string;
  name?: string;
  phone?: string;
};

export class LocalDialogue {
  private mode: Mode = "idle";
  private expecting: Expecting = null;
  private misses = 0;
  private res: ReservationSlots = {};
  private lead: LeadSlots = {};
  private msg: MessageSlots = {};
  private taker: OrderTaker | null = null;

  constructor(private readonly host: DialogueHost) {}

  async handle(text: string): Promise<{ text: string; streamed: boolean }> {
    const trimmed = text.trim();
    this.host.noteLanguage(trimmed);
    if (isTransferRequest(trimmed) || trimmed === "0") {
      return { text: await this.transfer(trimmed), streamed: false };
    }
    if (this.mode === "order") return { text: await this.orderTaker().handle(trimmed), streamed: false };
    if (this.mode === "reservation") return { text: await this.reservationTurn(trimmed), streamed: false };
    if (this.mode === "catering") return { text: await this.cateringTurn(trimmed), streamed: false };
    if (this.mode === "message") return { text: await this.messageTurn(trimmed), streamed: false };
    return { text: await this.idleTurn(trimmed), streamed: false };
  }

  private async transfer(text: string): Promise<string> {
    const result = await this.host.callTool("transfer_to_human", { reason: text });
    if (result.transferred === true) return "I'll connect you to the host stand now.";
    this.mode = "message";
    this.expecting = "message_body";
    this.msg = {};
    return "The host stand can't take a transfer right now. I can take a message and they'll call you back. What should I tell them?";
  }

  private async idleTurn(text: string): Promise<string> {
    const folded = text
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase();
    if (/\b(speak spanish|in spanish|en espanol|habla espanol)\b/.test(folded)) return "Claro. Sigo en español.";
    if (/\b(speak english|in english|en ingles|habla ingles)\b/.test(folded)) return "Of course. I'll continue in English.";
    if (/\btake a message\b/i.test(text)) {
      this.mode = "message";
      this.expecting = "message_body";
      this.misses = 0;
      return "Sure. What should I tell them?";
    }
    if (isGoodbye(text)) {
      this.host.setHandoff({ reasonCode: "goodbye", reason: "Caller said goodbye" });
      return this.host.callLanguage === "es"
        ? `Gracias por llamar a ${this.host.restaurant.name}. Buenas noches.`
        : `Thanks for calling ${this.host.restaurant.name}. Have a good evening.`;
    }
    if (this.shouldStartOrder(text)) {
      this.mode = "order";
      this.misses = 0;
      return this.orderTaker().handle(text);
    }
    const party = extractPartySize(text) ?? extractGuestCount(text);
    if (mentionsCatering(text) || (party != null && party > this.host.restaurant.policies.maxPartyOnPhone)) {
      this.misses = 0;
      return this.startCatering(text);
    }
    if (mentionsReservation(text) || (party != null && (dateFromUtterance(text, this.zone, this.host.now) || timeFromUtterance(text)))) {
      this.misses = 0;
      return this.startReservation(text);
    }
    if (mentionsHours(text) || mentionsLocation(text) || mentionsParking(text)) {
      this.misses = 0;
      return this.answerPlace(text);
    }
    if (mentionsMenu(text) || this.mentionsDish(text)) {
      this.misses = 0;
      return this.answerMenu(text);
    }
    this.misses += 1;
    if (this.misses >= 2) {
      return this.host.callLanguage === "es"
        ? "No estoy segura. Puedo pasarte al host, o tomar un recado."
        : "I'm not sure I caught that. I can transfer you to the host stand, or take a message.";
    }
    if (this.host.restaurant.ordering?.enabled) {
      return this.host.restaurant.ordering.mode === "dining"
        ? "I can take an order for a table, or help with hours and the menu."
        : "I can take a takeout or drive-thru order, or help with hours and the menu.";
    }
    return "I can help with hours, the menu, a table, or a private event. What do you need?";
  }

  private shouldStartOrder(text: string): boolean {
    if (!this.host.restaurant.ordering?.enabled) return false;
    if (/\b(how much|what are your hours|where are you|do you have parking)\b/i.test(text)) return false;
    const catalog = catalogFrom(this.host.restaurant);
    if (!catalog) return false;
    return utteranceHasItem(text, catalog) || /\b(takeout|to go|drive[- ]?thru|place an order)\b/i.test(text);
  }

  private orderTaker(): OrderTaker {
    if (!this.taker) this.taker = new OrderTaker(this.host);
    return this.taker;
  }

  private answerPlace(text: string): string {
    const bits: string[] = [];
    if (mentionsHours(text)) {
      const day = mentionedWeekday(text);
      if (this.host.callLanguage === "es") bits.push(day ? speakDayHoursEs(this.host.restaurant, day) : "Dime el día y te digo el horario.");
      else bits.push(day ? speakDayHours(this.host.restaurant, day) : speakWeekHours(this.host.restaurant));
    }
    if (mentionsLocation(text)) bits.push(`We're at ${this.host.restaurant.spokenAddress}.`);
    if (mentionsParking(text)) bits.push(this.host.restaurant.parking);
    return bits.join(" ");
  }

  private async answerMenu(text: string): Promise<string> {
    const answer = speakMenu(this.host.restaurant, text);
    if (answer.note) await this.host.callTool("flag_for_chef", { note: answer.note });
    return answer.text;
  }

  private mentionsDish(text: string): boolean {
    const lower = text.toLowerCase();
    return this.host.restaurant.menu.some((item) =>
      item.name
        .toLowerCase()
        .split(/\s+/)
        .some((word) => word.length > 4 && lower.includes(word)),
    );
  }

  private startReservation(text: string): Promise<string> {
    this.mode = "reservation";
    this.expecting = "reservation_details";
    this.absorbReservation(text);
    return this.advanceReservation();
  }

  private async reservationTurn(text: string): Promise<string> {
    if (this.expecting === "reservation_confirm") {
      if (isYes(text)) return this.commitReservation();
      if (isNo(text)) {
        this.expecting = "reservation_details";
        this.res.time = undefined;
        return "No problem. What should I change — the day, the time, or the party size?";
      }
    }
    this.absorbReservation(text);
    return this.advanceReservation();
  }

  private absorbReservation(text: string): void {
    const party = extractPartySize(text);
    if (party) this.res.partySize = party;
    const date = dateFromUtterance(text, this.zone, this.host.now);
    if (date) this.res.date = date;
    const time = timeFromUtterance(text);
    if (time) this.res.time = time;
    const phone = extractPhone(text);
    if (phone) this.res.phone = phone.e164;
    if (this.expecting === "reservation_name" || /\b(my name is|this is|i'm|i am)\b/i.test(text)) {
      const name = extractPersonName(text);
      if (name) this.res.name = name;
    }
  }

  private async advanceReservation(): Promise<string> {
    const slots = this.res;
    if (!slots.partySize || !slots.date || !slots.time) {
      this.expecting = "reservation_details";
      return "For how many people, and what day and time?";
    }
    if (slots.partySize > this.host.restaurant.policies.maxPartyOnPhone) {
      this.mode = "catering";
      this.lead.guestCount = slots.partySize;
      this.lead.date = slots.date;
      this.lead.occasion = this.lead.occasion ?? "private dining";
      return `For a party of ${slots.partySize}, we'll treat this as a private event so the kitchen can plan. ${this.advanceLead()}`;
    }
    const check = await this.host.callTool("check_availability", {
      date: slots.date,
      time: slots.time,
      partySize: slots.partySize,
    });
    if (check.available !== true) {
      const alternatives = Array.isArray(check.alternatives) ? check.alternatives.map(String) : [];
      const message = String(check.message ?? "That time isn't open.");
      this.res.time = undefined;
      this.expecting = "reservation_details";
      return `${message} ${speakAlternatives(alternatives)}`.trim();
    }
    const when = formatSpokenDate(slots.date, this.zone, this.host.now);
    const clock = formatSpokenTime(slots.time);
    if (!slots.name) {
      this.expecting = "reservation_name";
      return `I can do a table for ${slots.partySize} on ${when} at ${clock}. What name should I put it under?`;
    }
    if (!slots.phone) {
      this.expecting = "reservation_phone";
      return "What's the best phone number for the reservation?";
    }
    this.expecting = "reservation_confirm";
    return `I have a table for ${slots.partySize} on ${when} at ${clock}, under ${slots.name}, at ${speakPhone(slots.phone)}. Should I book it?`;
  }

  private async commitReservation(): Promise<string> {
    const result = await this.host.callTool("create_reservation", {
      date: this.res.date,
      time: this.res.time,
      partySize: this.res.partySize,
      name: this.res.name,
      phone: this.res.phone,
      notes: "",
      callerConfirmed: true,
    });
    if (result.ok !== true) {
      this.expecting = "reservation_details";
      this.res.time = undefined;
      return String(result.message ?? "I couldn't book that. Want another time?");
    }
    const code = String(result.code);
    const hold = this.host.restaurant.policies.holdMinutes;
    this.mode = "idle";
    this.expecting = null;
    this.res = {};
    return `You're booked. Confirmation ${code}. We'll hold the table for ${hold} minutes. Can I help with anything else?`;
  }

  private startCatering(text: string): string {
    this.mode = "catering";
    this.expecting = "lead_details";
    this.absorbLead(text);
    return this.advanceLead();
  }

  private async cateringTurn(text: string): Promise<string> {
    if (this.expecting === "lead_confirm") {
      if (isYes(text)) return this.commitLead();
      if (isNo(text)) {
        this.expecting = "lead_details";
        return "No problem. What should I change?";
      }
    }
    this.absorbLead(text);
    return this.advanceLead();
  }

  private absorbLead(text: string): void {
    const occasion = extractOccasion(text);
    if (occasion) this.lead.occasion = occasion;
    const guests = extractGuestCount(text);
    if (guests) this.lead.guestCount = guests;
    const date = dateFromUtterance(text, this.zone, this.host.now);
    if (date) this.lead.date = date;
    const location = extractLocation(text, this.host.restaurant);
    if (location) this.lead.location = location;
    const budget = extractBudget(text);
    if (budget != null) this.lead.budget = budget;
    const dietary = extractDietary(text);
    if (dietary) this.lead.dietary = dietary;
    if (readyToBook(text)) this.lead.ready = true;
    const phone = extractPhone(text);
    if (phone) this.lead.phone = phone.e164;
    if (this.expecting === "lead_contact" || /\b(my name is|this is|i'm|i am)\b/i.test(text)) {
      const name = extractPersonName(text);
      if (name) this.lead.name = name;
    }
  }

  private advanceLead(): string {
    const lead = this.lead;
    if (!lead.occasion) {
      this.expecting = "lead_details";
      return "What kind of event is it?";
    }
    if (!lead.date || !lead.guestCount || !lead.location) {
      this.expecting = "lead_details";
      return `A ${lead.occasion} sounds good. What date, about how many guests, and will it be at the restaurant or somewhere in the valley?`;
    }
    if (lead.budget == null || !lead.dietary) {
      this.expecting = "lead_budget";
      if (lead.budget == null && !lead.dietary) {
        return "What budget per person should I use, and any allergies I should flag for the chef? I can't promise the kitchen is allergen-free.";
      }
      if (lead.budget == null) return "What budget per person should I plan for?";
      return "Any allergies I should flag for the chef? I can't promise the kitchen is allergen-free. Say none if there aren't any.";
    }
    if (!lead.name || !lead.phone) {
      this.expecting = "lead_contact";
      return "Who should the owner reach, and what's the best number? They'll text only after they approve the note.";
    }
    this.expecting = "lead_confirm";
    const when = formatSpokenDate(lead.date, this.zone, this.host.now);
    const dietary = lead.dietary.replace(/\s*Flag for the chef\..*$/i, "").trim();
    const place = /^at\b/i.test(lead.location) ? lead.location : `at ${lead.location}`;
    return `Here's what I'll save for the owner: a ${lead.occasion} on ${when} for ${lead.guestCount} guests, ${place}, about $${lead.budget} a person. Dietary note: ${dietary}. I'll flag that for the chef. Nothing goes out until the owner approves the text. Should I save it and have them text ${speakPhone(lead.phone)} after approval?`;
  }

  private async commitLead(): Promise<string> {
    const result = await this.host.callTool("create_expo_lead", {
      contactName: this.lead.name,
      contactPhone: this.lead.phone,
      eventDate: this.lead.date,
      guestCount: this.lead.guestCount,
      location: this.lead.location,
      occasion: this.lead.occasion,
      budgetPerPerson: this.lead.budget,
      dietaryNeeds: this.lead.dietary,
      readyToBook: Boolean(this.lead.ready),
      callerAgreedToOwnerFollowUp: true,
    });
    if (result.ok !== true) {
      this.expecting = "lead_details";
      return `I still need a detail before I can save that. ${String(result.message ?? "Can you repeat the missing piece?")}`;
    }
    const temperature = String(result.temperature);
    this.mode = "idle";
    this.expecting = null;
    this.lead = {};
    if (temperature === "hot") {
      return "Saved. I put this at the top of the owner's list. They still approve the text, so you won't get a message until they do.";
    }
    if (temperature === "cold") {
      return "Saved. This may sit outside the usual events. The owner will review it, and nothing is texted until they approve.";
    }
    return "Saved. The owner will review it and approve any text before it's sent. You won't get a message until then.";
  }

  private async messageTurn(text: string): Promise<string> {
    if (this.expecting === "message_confirm") {
      if (isYes(text)) return this.commitMessage();
      if (isNo(text)) {
        this.expecting = "message_body";
        this.msg = {};
        return "Okay. Tell me the message again.";
      }
    }
    if (!this.msg.body) this.msg.body = text.trim();
    const phone = extractPhone(text);
    if (phone) this.msg.phone = phone.e164;
    const name = extractPersonName(text);
    if (name) this.msg.name = name;
    if (this.msg.body && this.msg.name && this.msg.phone) {
      this.expecting = "message_confirm";
      return `I'll tell the host: ${this.msg.body} The callback is ${this.msg.name} at ${speakPhone(this.msg.phone)}. Should I save that?`;
    }
    this.expecting = "message_contact";
    return "What name should I put on it, and what's the callback number?";
  }

  private async commitMessage(): Promise<string> {
    const result = await this.host.callTool("take_message", {
      callerName: this.msg.name,
      callbackNumber: this.msg.phone,
      body: this.msg.body,
      callerConfirmed: true,
    });
    if (result.ok !== true) {
      this.expecting = "message_body";
      return String(result.message ?? "I couldn't save that message. Want to try again?");
    }
    this.mode = "idle";
    this.expecting = null;
    this.msg = {};
    return "Saved. The host will get that message. Anything else?";
  }

  private get zone(): string {
    return this.host.restaurant.timezone;
  }
}
