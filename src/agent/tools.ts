import { randomBytes } from "node:crypto";
import { z } from "zod";
import { formatSpokenDate, formatSpokenTime, todayIso } from "../datetime.js";
import { normalizePhone, speakPhone } from "../phones.js";
import type { Restaurant } from "../restaurant.js";
import type { Store } from "../store.js";
import type { Handoff, Outcome } from "../types.js";
import { evaluateAvailability, normalizeServiceTime, speakAlternatives } from "./availability.js";
import { draftFollowUp, draftQuote } from "./drafts.js";
import { cancelReservation, findReservations, modifyReservation } from "../reservations.js";
import type { Reservation } from "../types.js";
import { speakDayHours, speakWeekHours } from "./hours.js";
import { searchMenu } from "./menu.js";
import { scoreLead } from "./scoring.js";
import { isWeekdayName, type Weekday } from "../datetime.js";
import type { KitchenNotifier } from "../ordering/kitchen.js";
import type { CanonicalOrder } from "../pos/order.js";
import { submitOrder } from "../ordering/submit.js";

export type ToolContext = {
  restaurant: Restaurant;
  store: Store;
  now: Date;
  callSid: string;
  transferNumber: string | null;
  allergyNotes: string[];
  addAllergyNote: (note: string) => void;
  setReservationId: (id: string) => void;
  setLeadId: (id: string) => void;
  setMessageId: (id: string) => void;
  setOrderId: (id: string) => void;
  setOutcome: (outcome: Outcome) => void;
  setHandoff: (handoff: Handoff | null) => void;
  kitchen: KitchenNotifier | null;
  expo?: { accept(order: CanonicalOrder): void } | null;
};

export type ToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

const objectSchema = {
  type: "object",
  additionalProperties: false,
} as const;

export const toolSpecs: ToolSpec[] = [
  {
    name: "get_restaurant_info",
    description: "Look up hours, location, parking, policies, or a short description. Use this instead of guessing.",
    parameters: {
      ...objectSchema,
      properties: {
        topic: { type: "string", enum: ["hours", "location", "parking", "policies", "about"] },
        day: { type: "string", description: "Optional weekday for hours, such as friday." },
      },
      required: ["topic"],
    },
  },
  {
    name: "search_menu",
    description: "Search the menu by dish, course, or diet. The result includes an allergen disclaimer when relevant. Never tell the caller a dish is safe.",
    parameters: {
      ...objectSchema,
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
  {
    name: "check_availability",
    description: "Check whether a party can book a date and time. Times use 24-hour HH:MM. Dates use YYYY-MM-DD.",
    parameters: {
      ...objectSchema,
      properties: {
        date: { type: "string" },
        time: { type: "string" },
        partySize: { type: "integer" },
      },
      required: ["date", "time", "partySize"],
    },
  },
  {
    name: "create_reservation",
    description: "Book a table only after the caller has confirmed the read-back. Set callerConfirmed to true only after a yes.",
    parameters: {
      ...objectSchema,
      properties: {
        date: { type: "string" },
        time: { type: "string" },
        partySize: { type: "integer" },
        name: { type: "string" },
        phone: { type: "string" },
        notes: { type: "string", description: "Special requests to save on the reservation for the host team: wine bottles or ice buckets, birthday/anniversary/celebration, flowers, seating or table preference, dietary notes or allergies. Copy the caller's request exactly." },
        callerConfirmed: { type: "boolean" },
      },
      required: ["date", "time", "partySize", "name", "phone", "callerConfirmed"],
    },
  },
  {
    name: "find_reservation",
    description:
      "Find the caller's existing active reservation by name and/or phone number (optionally a date). Returns reservation ids to use with modify_reservation or cancel_reservation. Never read any code aloud.",
    parameters: {
      ...objectSchema,
      properties: {
        name: { type: "string" },
        phone: { type: "string" },
        date: { type: "string", description: "Optional current reservation date, YYYY-MM-DD." },
      },
      required: [],
    },
  },
  {
    name: "modify_reservation",
    description:
      "Move or change an existing reservation (day, time, party size, or notes) after the caller confirms the change. Pass only the fields that change. If the new slot is full, returns nearby open times.",
    parameters: {
      ...objectSchema,
      properties: {
        reservationId: { type: "string" },
        date: { type: "string", description: "New date, YYYY-MM-DD." },
        time: { type: "string", description: "New time, 24-hour HH:MM." },
        partySize: { type: "integer" },
        notes: { type: "string", description: "Special requests to save on the reservation for the host team: wine bottles or ice buckets, birthday/anniversary/celebration, flowers, seating or table preference, dietary notes or allergies. Copy the caller's request exactly." },
        callerConfirmed: { type: "boolean" },
      },
      required: ["reservationId", "callerConfirmed"],
    },
  },
  {
    name: "cancel_reservation",
    description: "Cancel an existing reservation after the caller confirms they want to cancel it.",
    parameters: {
      ...objectSchema,
      properties: {
        reservationId: { type: "string" },
        callerConfirmed: { type: "boolean" },
      },
      required: ["reservationId", "callerConfirmed"],
    },
  },
  {
    name: "create_expo_lead",
    description:
      "Save a catering or private-event lead, score it, and draft a follow-up text. Does not send the text. callerAgreedToOwnerFollowUp must be true only after the caller agrees the owner may text them after approval.",
    parameters: {
      ...objectSchema,
      properties: {
        contactName: { type: "string" },
        contactPhone: { type: "string" },
        eventDate: { type: "string" },
        guestCount: { type: "integer" },
        location: { type: "string" },
        occasion: { type: "string" },
        budgetPerPerson: { type: "number" },
        dietaryNeeds: { type: "string" },
        readyToBook: { type: "boolean" },
        callerAgreedToOwnerFollowUp: { type: "boolean" },
      },
      required: [
        "contactName",
        "contactPhone",
        "eventDate",
        "guestCount",
        "location",
        "occasion",
        "budgetPerPerson",
        "dietaryNeeds",
        "readyToBook",
        "callerAgreedToOwnerFollowUp",
      ],
    },
  },
  {
    name: "flag_for_chef",
    description: "Write an allergy or dietary flag on the call for the chef. This is not a safety clearance.",
    parameters: {
      ...objectSchema,
      properties: { note: { type: "string" } },
      required: ["note"],
    },
  },
  {
    name: "transfer_to_human",
    description: "Transfer the caller to the host stand, or report that a message should be taken instead.",
    parameters: {
      ...objectSchema,
      properties: { reason: { type: "string" } },
      required: ["reason"],
    },
  },
  {
    name: "submit_order",
    description:
      "Price and send a takeout or drive-thru order to the kitchen. For takeout, send it as soon as you have the items and the caller's name; do not ask permission. Pickup is always in 15 to 30 minutes. This does not text the guest.",
    parameters: {
      ...objectSchema,
      properties: {
        service: { type: "string", enum: ["takeout", "drive-thru"] },
        customerName: { type: "string", description: "Caller's name for the takeout order. Required before calling submit_order." },
        callerConfirmed: { type: "boolean" },
        table: { type: "string" },
        allergy: { type: "string" },
        pickup: { type: "string" },
        lines: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              itemId: { type: "string" },
              quantity: { type: "integer" },
              size: { type: "string" },
              modifiers: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    id: { type: "string" },
                    count: { type: "integer" },
                  },
                  required: ["id", "count"],
                },
              },
            },
            required: ["itemId", "quantity", "modifiers"],
          },
        },
      },
      required: ["service", "customerName", "lines"],
    },
  },
  {
    name: "take_message",
    description: "Save a message for the host after the caller confirms it.",
    parameters: {
      ...objectSchema,
      properties: {
        callerName: { type: "string" },
        callbackNumber: { type: "string" },
        body: { type: "string" },
        callerConfirmed: { type: "boolean" },
      },
      required: ["callerName", "callbackNumber", "body", "callerConfirmed"],
    },
  },
];

const infoSchema = z.object({
  topic: z.enum(["hours", "location", "parking", "policies", "about"]),
  day: z.string().optional(),
});

const menuSchema = z.object({ query: z.string().min(1) });

const slotSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{2}:\d{2}$/),
  partySize: z.number().int().positive().max(500),
});

const reservationSchema = slotSchema.extend({
  name: z.string().min(1),
  phone: z.string().min(7),
  notes: z.string().optional(),
  callerConfirmed: z.boolean(),
});

const leadSchema = z.object({
  contactName: z.string().min(1),
  contactPhone: z.string().min(7),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  guestCount: z.number().int().positive().max(500),
  location: z.string().min(1),
  occasion: z.string().min(1),
  budgetPerPerson: z.number().nonnegative(),
  dietaryNeeds: z.string().min(1),
  readyToBook: z.boolean(),
  callerAgreedToOwnerFollowUp: z.boolean(),
});

const flagSchema = z.object({ note: z.string().min(1) });
const transferSchema = z.object({ reason: z.string().min(1) });
const messageSchema = z.object({
  callerName: z.string().min(1),
  callbackNumber: z.string().min(7),
  body: z.string().min(1),
  callerConfirmed: z.boolean(),
});

export async function executeTool(name: string, raw: unknown, ctx: ToolContext): Promise<Record<string, unknown>> {
  switch (name) {
    case "get_restaurant_info":
      return info(raw, ctx);
    case "search_menu":
      return menu(raw, ctx);
    case "check_availability":
      return availability(raw, ctx);
    case "create_reservation":
      return reservation(raw, ctx);
    case "find_reservation":
      return findReservationTool(raw, ctx);
    case "modify_reservation":
      return modifyReservationTool(raw, ctx);
    case "cancel_reservation":
      return cancelReservationTool(raw, ctx);
    case "create_expo_lead":
      return lead(raw, ctx);
    case "flag_for_chef":
      return flag(raw, ctx);
    case "transfer_to_human":
      return transfer(raw, ctx);
    case "take_message":
      return message(raw, ctx);
    case "submit_order":
      return submitOrder(raw, ctx);
    default:
      return { ok: false, error: "unknown_tool", message: `Unknown tool ${name}` };
  }
}

function info(raw: unknown, ctx: ToolContext): Record<string, unknown> {
  const parsed = infoSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues.map((issue) => issue.message));
  const restaurant = ctx.restaurant;
  if (parsed.data.topic === "hours") {
    const day = parsed.data.day?.toLowerCase();
    const speech = day && isWeekdayName(day) ? speakDayHours(restaurant, day as Weekday) : speakWeekHours(restaurant);
    return { ok: true, topic: "hours", speech, hours: restaurant.hours };
  }
  if (parsed.data.topic === "location") {
    return {
      ok: true,
      topic: "location",
      speech: `We're at ${restaurant.spokenAddress}.`,
      address: `${restaurant.address}, ${restaurant.city}, ${restaurant.region} ${restaurant.postalCode}`,
    };
  }
  if (parsed.data.topic === "parking") {
    return { ok: true, topic: "parking", speech: restaurant.parking };
  }
  if (parsed.data.topic === "policies") {
    const speech = `${restaurant.policies.largeParty} ${restaurant.policies.cancellation} We'll hold a table for ${restaurant.policies.holdMinutes} minutes. ${restaurant.policies.kids} ${restaurant.policies.dress}`;
    return { ok: true, topic: "policies", speech, policies: restaurant.policies };
  }
  return {
    ok: true,
    topic: "about",
    speech: `${restaurant.name} is ${restaurant.cuisine.toLowerCase()}. ${restaurant.tagline}`,
  };
}

function menu(raw: unknown, ctx: ToolContext): Record<string, unknown> {
  const parsed = menuSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues.map((issue) => issue.message));
  const found = searchMenu(ctx.restaurant, parsed.data.query);
  return {
    ok: true,
    items: found.items.map((item) => ({
      name: item.name,
      description: item.description,
      price: item.price,
      course: item.course,
      tags: item.tags,
      allergens: item.allergens,
    })),
    allergenQuestion: found.allergenQuestion,
    disclaimer: ctx.restaurant.allergenPolicy,
    speechGuidance: "Never say the dish is safe or guaranteed allergen-free. Offer to flag it for the chef.",
  };
}

function availability(raw: unknown, ctx: ToolContext): Record<string, unknown> {
  const parsed = slotSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues.map((issue) => issue.message));
  const normalizedTime = normalizeServiceTime(ctx.restaurant, parsed.data.date, parsed.data.time);
  const result = evaluateAvailability(ctx.restaurant, ctx.store, parsed.data.date, normalizedTime, parsed.data.partySize, ctx.now);
  const spokenWhen = `${formatSpokenDate(parsed.data.date, ctx.restaurant.timezone, ctx.now)} at ${formatSpokenTime(normalizedTime)}`;
  if (result.available) {
    return { ok: true, available: true, spokenWhen, seatsRemaining: result.seatsRemaining, partySize: parsed.data.partySize };
  }
  return {
    ok: true,
    available: false,
    reason: result.reason,
    spokenWhen,
    alternatives: result.alternatives,
    alternativeSpeech: speakAlternatives(result.alternatives),
    message: result.message,
  };
}

function reservation(raw: unknown, ctx: ToolContext): Record<string, unknown> {
  const parsed = reservationSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues.map((issue) => issue.message));
  if (!parsed.data.callerConfirmed) {
    return { ok: false, error: "caller_has_not_confirmed", message: "Read the details back and wait for a yes before booking." };
  }
  const phone = normalizePhone(parsed.data.phone);
  if (!phone) return { ok: false, error: "bad_phone", message: "That phone number doesn't look complete." };
  const normalizedTime = normalizeServiceTime(ctx.restaurant, parsed.data.date, parsed.data.time);
  const slot = evaluateAvailability(ctx.restaurant, ctx.store, parsed.data.date, normalizedTime, parsed.data.partySize, ctx.now);
  if (!slot.available) {
    return {
      ok: false,
      error: slot.reason,
      message: slot.message,
      alternatives: slot.alternatives,
      alternativeSpeech: speakAlternatives(slot.alternatives),
    };
  }
  const notes = [parsed.data.notes?.trim(), ...ctx.allergyNotes].filter(Boolean).join(" ");
  const saved = ctx.store.addReservation({
    id: makeId("res"),
    code: makeCode(ctx.restaurant),
    restaurantId: ctx.restaurant.id,
    date: parsed.data.date,
    time: normalizedTime,
    partySize: parsed.data.partySize,
    name: parsed.data.name.trim(),
    phone,
    notes,
    callSid: ctx.callSid,
    createdAt: ctx.now.toISOString(),
    status: "confirmed",
  });
  ctx.setReservationId(saved.id);
  ctx.setOutcome("reservation");
  return {
    ok: true,
    reservationId: saved.id,
    code: saved.code,
    spokenWhen: `${formatSpokenDate(saved.date, ctx.restaurant.timezone, ctx.now)} at ${formatSpokenTime(saved.time)}`,
    partySize: saved.partySize,
    name: saved.name,
    phone: speakPhone(saved.phone),
    holdMinutes: ctx.restaurant.policies.holdMinutes,
  };
}

const findSchema = z.object({
  name: z.string().optional(),
  phone: z.string().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const modifySchema = z.object({
  reservationId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  partySize: z.number().int().positive().max(500).optional(),
  notes: z.string().optional(),
  callerConfirmed: z.boolean(),
});

const cancelSchema = z.object({
  reservationId: z.string().min(1),
  callerConfirmed: z.boolean(),
});

function describeReservation(reservation: Reservation, ctx: ToolContext): Record<string, unknown> {
  return {
    reservationId: reservation.id,
    date: reservation.date,
    time: reservation.time,
    spokenWhen: `${formatSpokenDate(reservation.date, ctx.restaurant.timezone, ctx.now)} at ${formatSpokenTime(reservation.time)}`,
    partySize: reservation.partySize,
    name: reservation.name,
    phone: speakPhone(reservation.phone),
    notes: reservation.notes,
  };
}

function findReservationTool(raw: unknown, ctx: ToolContext): Record<string, unknown> {
  const parsed = findSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues.map((issue) => issue.message));
  const matches = findReservations(ctx.store, parsed.data).filter((item) => item.restaurantId === ctx.restaurant.id);
  if (!matches.length) {
    return {
      ok: true,
      found: 0,
      reservations: [],
      message: "No matching active reservation. Ask for the name and phone number it was booked under, or offer to take a message for the host.",
    };
  }
  return { ok: true, found: matches.length, reservations: matches.map((item) => describeReservation(item, ctx)) };
}

function modifyReservationTool(raw: unknown, ctx: ToolContext): Record<string, unknown> {
  const parsed = modifySchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues.map((issue) => issue.message));
  if (!parsed.data.callerConfirmed) {
    return { ok: false, error: "caller_has_not_confirmed", message: "Read the change back and wait for a yes before modifying." };
  }
  const { reservationId, callerConfirmed: _confirmed, ...changes } = parsed.data;
  const result = modifyReservation(ctx.restaurant, ctx.store, { id: reservationId, ...changes }, ctx.now);
  if (!result.ok) {
    return {
      ok: false,
      available: false,
      error: result.reason,
      message: result.message,
      alternatives: result.alternatives,
      alternativeSpeech: result.alternatives.length ? speakAlternatives(result.alternatives) : undefined,
      alternativeDate: result.alternativeDate,
    };
  }
  ctx.setReservationId(result.reservation.id);
  ctx.setOutcome("reservation");
  return { ok: true, available: true, ...describeReservation(result.reservation, ctx), previous: result.previous };
}

function cancelReservationTool(raw: unknown, ctx: ToolContext): Record<string, unknown> {
  const parsed = cancelSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues.map((issue) => issue.message));
  if (!parsed.data.callerConfirmed) {
    return { ok: false, error: "caller_has_not_confirmed", message: "Confirm with the caller before canceling." };
  }
  const existing = ctx.store.getReservation(parsed.data.reservationId);
  if (existing && existing.restaurantId !== ctx.restaurant.id) {
    return { ok: false, error: "not_found", message: "I couldn't find an active reservation to cancel." };
  }
  const result = cancelReservation(ctx.store, parsed.data.reservationId, ctx.now);
  if (!result.ok) return { ok: false, error: result.error, message: result.message };
  ctx.setReservationId(result.reservation.id);
  return { ok: true, canceled: true, ...describeReservation(result.reservation, ctx) };
}

function lead(raw: unknown, ctx: ToolContext): Record<string, unknown> {
  const parsed = leadSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues.map((issue) => issue.message));
  if (!parsed.data.callerAgreedToOwnerFollowUp) {
    return {
      ok: false,
      error: "caller_has_not_agreed",
      message: "Ask the caller before saving a lead the owner may text about.",
    };
  }
  const phone = normalizePhone(parsed.data.contactPhone);
  if (!phone) return { ok: false, error: "bad_phone", message: "That phone number doesn't look complete." };
  if (parsed.data.eventDate < todayIso(ctx.now, ctx.restaurant.timezone)) {
    return { ok: false, error: "past_date", message: "That event date has already passed." };
  }
  const scored = scoreLead(
    {
      budgetPerPerson: parsed.data.budgetPerPerson,
      guestCount: parsed.data.guestCount,
      location: parsed.data.location,
      occasion: parsed.data.occasion,
      eventDate: parsed.data.eventDate,
      readyToBook: parsed.data.readyToBook,
    },
    ctx.restaurant,
    ctx.now,
  );
  const draftInput = {
    contactName: parsed.data.contactName.trim(),
    eventDate: parsed.data.eventDate,
    guestCount: parsed.data.guestCount,
    location: parsed.data.location.trim(),
    occasion: parsed.data.occasion.trim(),
    budgetPerPerson: parsed.data.budgetPerPerson,
    dietaryNeeds: parsed.data.dietaryNeeds.trim(),
    temperature: scored.temperature,
    score: scored.score,
    reasons: scored.reasons,
    now: ctx.now,
  };
  const saved = ctx.store.addLead({
    id: makeId("lead"),
    restaurantId: ctx.restaurant.id,
    status: "pending_owner_approval",
    createdAt: ctx.now.toISOString(),
    callSid: ctx.callSid,
    contactName: draftInput.contactName,
    contactPhone: phone,
    eventDate: draftInput.eventDate,
    guestCount: draftInput.guestCount,
    location: draftInput.location,
    occasion: draftInput.occasion,
    budgetPerPerson: draftInput.budgetPerPerson,
    dietaryNeeds: draftInput.dietaryNeeds,
    readyToBook: parsed.data.readyToBook,
    inServiceArea: scored.inServiceArea,
    score: scored.score,
    temperature: scored.temperature,
    scoreReasons: scored.reasons,
    quoteOutline: draftQuote(ctx.restaurant, draftInput),
    followUpText: draftFollowUp(ctx.restaurant, draftInput),
    approvedAt: null,
    declinedAt: null,
    sentAt: null,
    smsSid: null,
  });
  ctx.setLeadId(saved.id);
  ctx.setOutcome("catering_lead");
  return {
    ok: true,
    leadId: saved.id,
    status: saved.status,
    score: saved.score,
    temperature: saved.temperature,
    reasons: saved.scoreReasons,
    followUpText: saved.followUpText,
    quoteOutline: saved.quoteOutline,
    smsSent: false,
  };
}

function flag(raw: unknown, ctx: ToolContext): Record<string, unknown> {
  const parsed = flagSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues.map((issue) => issue.message));
  ctx.addAllergyNote(parsed.data.note.trim());
  return { ok: true, disclaimer: ctx.restaurant.allergenPolicy, flagged: true };
}

function transfer(raw: unknown, ctx: ToolContext): Record<string, unknown> {
  const parsed = transferSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues.map((issue) => issue.message));
  if (ctx.transferNumber) {
    ctx.setHandoff({
      reasonCode: "live-agent-handoff",
      reason: parsed.data.reason,
      transferNumber: ctx.transferNumber,
    });
    ctx.setOutcome("transfer");
    return { ok: true, transferred: true, transferNumber: ctx.transferNumber };
  }
  return { ok: true, transferred: false, transferNumber: null, message: "No host number is configured. Take a message." };
}

function message(raw: unknown, ctx: ToolContext): Record<string, unknown> {
  const parsed = messageSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues.map((issue) => issue.message));
  if (!parsed.data.callerConfirmed) {
    return { ok: false, error: "caller_has_not_confirmed", message: "Read the message back and wait for a yes." };
  }
  const phone = normalizePhone(parsed.data.callbackNumber);
  if (!phone) return { ok: false, error: "bad_phone", message: "That callback number doesn't look complete." };
  const saved = ctx.store.addMessage({
    id: makeId("msg"),
    callSid: ctx.callSid,
    callerName: parsed.data.callerName.trim(),
    callbackNumber: phone,
    body: parsed.data.body.trim(),
    createdAt: ctx.now.toISOString(),
  });
  ctx.setMessageId(saved.id);
  ctx.setOutcome("message");
  return { ok: true, messageId: saved.id };
}

function invalid(issues: string[]): Record<string, unknown> {
  return { ok: false, error: "invalid_arguments", message: issues.join(" ") };
}

function makeId(prefix: string): string {
  return `${prefix}_${randomBytes(4).toString("hex")}`;
}

function makeCode(restaurant: Restaurant): string {
  const initials = restaurant.name
    .split(/\s+/)
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return `${initials}-${randomBytes(2).toString("hex").toUpperCase()}`;
}
