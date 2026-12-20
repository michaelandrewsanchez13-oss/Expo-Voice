import type { EarpieceHub } from "../earpiece/hub.js";
import { isCookRole, type EarRole } from "../earpiece/roles.js";
import { toSpanishKitchen } from "../earpiece/spanish.js";
import type { Kitchen, Plate } from "./engine.js";
import type { StationId } from "./menu.js";

export type Actor = "chef" | "sous" | "cook" | "system" | "guest";

export type ChefIntent =
  | { type: "hold"; table?: string }
  | { type: "resume"; table?: string }
  | { type: "fire"; table?: string; course?: string }
  | { type: "waiting"; station?: string }
  | { type: "delayed" }
  | { type: "eightySix"; item?: string }
  | { type: "cancel"; ticket?: string }
  | { type: "repeat" }
  | { type: "status"; table?: string }
  | { type: "verify"; table?: string }
  | { type: "unknown"; text: string };

export type ServiceEvent = {
  event_id: string;
  event_type: string;
  ticket_id: string | null;
  table_id: string | null;
  station_id: string | null;
  actor: Actor;
  timestamp: number;
  previous_state: string | null;
  new_state: string | null;
  simulated: boolean;
};

export type InstructionRecord = {
  instruction_id: string;
  ticket_id: string | null;
  target_station: string;
  original_text: string;
  translated_text: string;
  priority: "routine" | "urgent";
  acknowledgment_status: "pending" | "acked";
  created_at: number;
};

export type AllergyVerification = {
  ticket_id: string;
  table_id: string;
  allergy_type: string;
  required_stations: string[];
  acknowledgment_records: Array<{ station: string; at: number }>;
  chef_verification_status: "pending" | "verified";
  release_authorization: boolean;
  state:
    | "ALLERGY_DETECTED"
    | "ALLERGY_RECORDED"
    | "STATION_NOTIFICATION_PENDING"
    | "STATION_ACKNOWLEDGED"
    | "ESCALATION_REQUIRED"
    | "CHEF_VERIFICATION_PENDING"
    | "CHEF_VERIFIED"
    | "RELEASE_AUTHORIZED";
};

export type CommandResult = {
  ok: boolean;
  spoken: string;
  intent: ChefIntent["type"];
  stations?: string[];
};

const COURSES: Record<string, string> = {
  appetizer: "app",
  appetizers: "app",
  apps: "app",
  app: "app",
  starter: "app",
  starters: "app",
  mains: "main",
  main: "main",
  dessert: "dessert",
  desserts: "dessert",
};

export class KitchenIntel {
  readonly events: ServiceEvent[] = [];
  readonly instructions: InstructionRecord[] = [];
  readonly verifications: AllergyVerification[] = [];
  lastInstruction: string | null = null;
  interrupted = false;
  private seq = 0;
  readonly simulated = true;

  constructor(
    private kitchen: Kitchen,
    private earpiece: EarpieceHub,
    private tickets: () => Array<{ id: string; number: number; table: string; source: string; plateIds: string[] }>,
  ) {}

  bind(
    kitchen: Kitchen,
    earpiece: EarpieceHub,
    tickets: () => Array<{ id: string; number: number; table: string; source: string; plateIds: string[] }>,
  ): void {
    this.kitchen = kitchen;
    this.earpiece = earpiece;
    this.tickets = tickets;
    this.events.length = 0;
    this.instructions.length = 0;
    this.verifications.length = 0;
    this.lastInstruction = null;
    this.interrupted = false;
  }

  noteTicket(ticket: { id: string; number: number; table: string; source: string; plateIds: string[] }): void {
    this.record("order_received", ticket.id, ticket.table, null, "guest", null, ticket.source);
    this.record("ticket_created", ticket.id, ticket.table, null, "system", null, "open");
    const plates = this.kitchen.plates.filter((plate) => ticket.plateIds.includes(plate.id));
    for (const plate of plates) {
      this.record("ticket_routed", ticket.id, ticket.table, plate.station, "system", null, plate.station);
      if (plate.allergy) this.openAllergy(ticket, plate);
    }
  }

  noteInstruction(station: string, original: string, translated: string, priority: "routine" | "urgent"): void {
    this.instructions.push({
      instruction_id: this.id("ins"),
      ticket_id: null,
      target_station: station,
      original_text: original,
      translated_text: translated,
      priority,
      acknowledgment_status: "pending",
      created_at: this.kitchen.now,
    });
    this.record("station_notified", null, tableFrom(original), station, "system", original, translated);
  }

  command(actor: Actor, text: string): CommandResult {
    const intent = parseChef(text);
    if (intent.type === "unknown") return { ok: false, spoken: "I need a table, a ticket, or a station. I will not guess.", intent: "unknown" };
    if (intent.type === "repeat") return this.repeat(actor);
    if (intent.type === "waiting") return this.waiting(intent.station);
    if (intent.type === "delayed") return this.delayed();
    if (intent.type === "status") return this.status(intent.table);
    if (!this.authorized(actor, intent)) {
      return { ok: false, spoken: "That action needs the chef.", intent: intent.type };
    }
    if (intent.type === "hold") return this.hold(intent.table, text);
    if (intent.type === "resume") return this.resume(intent.table);
    if (intent.type === "fire") return this.fire(intent.table, intent.course);
    if (intent.type === "eightySix") return this.eightySix(intent.item);
    if (intent.type === "cancel") return this.cancel(intent.ticket);
    if (intent.type === "verify") return this.verify(intent.table);
    return { ok: false, spoken: "I could not place that instruction.", intent: "unknown" };
  }

  acknowledge(station: string, at = this.kitchen.now): void {
    for (const instruction of this.instructions) {
      if (instruction.target_station === station && instruction.acknowledgment_status === "pending") {
        instruction.acknowledgment_status = "acked";
      }
    }
    for (const verification of this.verifications) {
      if (!verification.required_stations.includes(station)) continue;
      if (verification.acknowledgment_records.some((row) => row.station === station)) continue;
      verification.acknowledgment_records.push({ station, at });
      const heard = verification.required_stations.every((needed) => verification.acknowledgment_records.some((row) => row.station === needed));
      verification.state = heard ? "CHEF_VERIFICATION_PENDING" : "STATION_ACKNOWLEDGED";
      this.record("station_acknowledged", verification.ticket_id, verification.table_id, station, "cook", "pending", "acked");
      if (heard) this.record("allergy_verification_requested", verification.ticket_id, verification.table_id, station, "system", "STATION_ACKNOWLEDGED", "CHEF_VERIFICATION_PENDING");
    }
  }

  escalateMissing(now = this.kitchen.now): string[] {
    const spoken: string[] = [];
    for (const verification of this.verifications) {
      if (verification.release_authorization) continue;
      const missing = verification.required_stations.filter((station) => !verification.acknowledgment_records.some((row) => row.station === station));
      if (!missing.length) continue;
      const age = now - (this.events.find((event) => event.event_type === "allergy_recorded" && event.ticket_id === verification.ticket_id)?.timestamp ?? now);
      if (age < 40) continue;
      if (verification.state === "ESCALATION_REQUIRED") continue;
      verification.state = "ESCALATION_REQUIRED";
      const line = `Chef, ${missing.join(" and ")} has not acknowledged the allergy alert for ticket ${verification.ticket_id.replace("ticket-", "")}. The ticket remains held.`;
      spoken.push(line);
      this.earpiece.announce(line, now);
      this.record("escalation", verification.ticket_id, verification.table_id, missing[0] ?? null, "system", "STATION_NOTIFICATION_PENDING", "ESCALATION_REQUIRED");
    }
    return spoken;
  }

  interrupt(): void {
    this.interrupted = true;
    this.record("conversation_interrupted", null, null, null, "system", "open", "interrupted");
  }

  recover(): CommandResult {
    this.interrupted = false;
    this.record("conversation_recovered", null, null, null, "system", "interrupted", "open");
    if (!this.lastInstruction) return { ok: true, spoken: "Kitchen state is intact. No instruction to repeat.", intent: "repeat" };
    return this.repeat("chef");
  }

  pacing(table?: string) {
    const labels = table ? [table] : [...new Set(this.kitchen.plates.map((plate) => plate.tableLabel))];
    return labels.map((label) => this.tablePace(label));
  }

  report() {
    const acks = this.events.filter((event) => event.event_type === "station_acknowledged");
    const byStation = new Map<string, number[]>();
    for (const event of acks) {
      if (!event.station_id) continue;
      const opened = this.events.find((row) => row.event_type === "station_notified" && row.station_id === event.station_id);
      const wait = opened ? Math.max(0, event.timestamp - opened.timestamp) : 0;
      const list = byStation.get(event.station_id) ?? [];
      list.push(wait);
      byStation.set(event.station_id, list);
    }
    const averages = [...byStation.entries()].map(([station, waits]) => ({
      station,
      averageAckSeconds: waits.length ? Math.round(waits.reduce((sum, value) => sum + value, 0) / waits.length) : 0,
    }));
    averages.sort((a, b) => b.averageAckSeconds - a.averageAckSeconds);
    const bottleneck = averages[0];
    const delayed = this.kitchen.plates.filter((plate) => plate.status !== "served" && plate.status !== "void" && this.kitchen.now - plate.orderAt > plate.expectedCook + plate.expectedPlate);
    return {
      simulated: true,
      note: "These figures are from this simulated service, not live restaurant performance.",
      totalOrders: this.tickets().length,
      ticketProcessing: this.tickets().map((ticket) => ({
        ticket: ticket.number,
        table: ticket.table,
        plates: ticket.plateIds.length,
      })),
      courseDelays: delayed.map((plate) => ({ table: plate.tableLabel, item: plate.spoken, station: plate.station, course: plate.course })),
      stationAcknowledgmentTimes: averages,
      unacknowledged: this.instructions.filter((instruction) => instruction.acknowledgment_status === "pending").map((instruction) => instruction.instruction_id),
      allergyHolds: this.verifications.filter((verification) => !verification.release_authorization).map((verification) => verification.ticket_id),
      repeatedInstructions: this.events.filter((event) => event.event_type === "instruction_repeated").length,
      tableInterruptions: this.events.filter((event) => event.event_type === "ticket_held").length,
      bottlenecks: averages,
      spoken: bottleneck
        ? `${title(bottleneck.station)} station had the longest average acknowledgment time during this simulated service. ${this.events.filter((event) => event.event_type === "escalation").length} tickets required escalation.`
        : "No station acknowledgments recorded in this simulated service.",
      timeline: this.events,
    };
  }

  route(station: StationId | EarRole, original: string): string {
    const language = isCookRole(station) ? this.earpiece.languageFor(station) : "en";
    const translated = language === "es" ? toSpanishKitchen(original) : original;
    this.noteInstruction(station, original, translated, /allergy|hold|86/i.test(original) ? "urgent" : "routine");
    return translated;
  }

  private hold(table: string | undefined, text: string): CommandResult {
    const resolved = this.resolveTable(table);
    if (!resolved.ok) return resolved.result;
    this.kitchen.holdTable(resolved.table);
    const stations = this.earpiece.holdTable(resolved.table, text.includes("still on") ? text : `Hold table ${resolved.table}, still on apps.`, this.kitchen.now);
    this.lastInstruction = text;
    this.record("ticket_held", this.ticketIdFor(resolved.table), resolved.table, stations.join(","), "chef", "open", "held");
    return { ok: true, spoken: `Holding table ${resolved.table}. Only ${stations.join(" and ") || "no station"} heard it.`, intent: "hold", stations };
  }

  private resume(table: string | undefined): CommandResult {
    const resolved = this.resolveTable(table);
    if (!resolved.ok) return resolved.result;
    const before = this.kitchen.plates.length;
    this.kitchen.resumeTable(resolved.table);
    this.record("ticket_resumed", this.ticketIdFor(resolved.table), resolved.table, null, "chef", "held", "open");
    if (this.kitchen.plates.length !== before) return { ok: false, spoken: "Resume refused. A ticket would have been duplicated.", intent: "resume" };
    return { ok: true, spoken: `Table ${resolved.table} is resumed. No new ticket was created.`, intent: "resume" };
  }

  private fire(table: string | undefined, course: string | undefined): CommandResult {
    const resolved = this.resolveTable(table);
    if (!resolved.ok) return resolved.result;
    if (!course) return { ok: false, spoken: "Which course should fire?", intent: "fire" };
    this.kitchen.releaseCourse(resolved.table, course);
    this.record("course_started", this.ticketIdFor(resolved.table), resolved.table, null, "chef", "held", course);
    return { ok: true, spoken: `Firing ${course} for table ${resolved.table}.`, intent: "fire" };
  }

  private waiting(station: string | undefined): CommandResult {
    if (!station) return { ok: false, spoken: "Which station?", intent: "waiting" };
    const plates = this.kitchen.plates.filter((plate) => plate.station === station && plate.status === "queued");
    const spoken = plates.length ? `${title(station)} is waiting on ${plates.map((plate) => `${plate.spoken} for table ${plate.tableLabel}`).join(", ")}.` : `${title(station)} has nothing waiting.`;
    return { ok: true, spoken, intent: "waiting" };
  }

  private delayed(): CommandResult {
    const late = this.pacing().flatMap((row) => row.delayed);
    return { ok: true, spoken: late.length ? `Delayed: ${late.join("; ")}.` : "Nothing is delayed.", intent: "delayed" };
  }

  private status(table: string | undefined): CommandResult {
    const resolved = this.resolveTable(table);
    if (!resolved.ok) return resolved.result;
    return { ok: true, spoken: this.tablePace(resolved.table).spoken, intent: "status" };
  }

  private eightySix(item: string | undefined): CommandResult {
    if (!item) return { ok: false, spoken: "Which item is 86?", intent: "eightySix" };
    const found = this.kitchen.menu.items.find((entry) => entry.id === item || entry.name.toLowerCase().includes(item) || (entry.call ?? "").includes(item));
    if (!found) return { ok: false, spoken: `I don't have ${item} on the board.`, intent: "eightySix" };
    this.kitchen.eightySix(found.id, this.kitchen.now);
    this.record("item_86", null, null, found.station, "chef", found.id, "86");
    return { ok: true, spoken: `86 ${found.call ?? found.name}.`, intent: "eightySix" };
  }

  private cancel(ticket: string | undefined): CommandResult {
    if (!ticket) return { ok: false, spoken: "Which ticket should I cancel?", intent: "cancel" };
    const found = this.tickets().filter((entry) => String(entry.number) === ticket || entry.id === ticket || entry.id === `ticket-${ticket}`);
    if (found.length !== 1) return { ok: false, spoken: found.length ? "More than one ticket matches. Which ticket ID?" : `I do not have ticket ${ticket}.`, intent: "cancel" };
    const target = found[0]!;
    const count = this.kitchen.cancelTicket(target.id);
    this.record("ticket_cancelled", target.id, target.table, null, "chef", "open", "cancelled");
    return { ok: true, spoken: count ? `Ticket ${target.number} is cancelled. The history is kept.` : `Ticket ${target.number} had nothing left to cancel.`, intent: "cancel" };
  }

  private verify(table: string | undefined): CommandResult {
    const resolved = this.resolveTable(table, true);
    if (!resolved.ok) return resolved.result;
    const open = this.verifications.filter((verification) => verification.table_id === resolved.table && !verification.release_authorization);
    if (!open.length) return { ok: false, spoken: `No allergy hold is open on ${resolved.table}.`, intent: "verify" };
    const waiting = open.filter((verification) => verification.required_stations.some((station) => !verification.acknowledgment_records.some((row) => row.station === station)));
    if (waiting.length) return { ok: false, spoken: `Table ${resolved.table} is still waiting on a station acknowledgment. The ticket stays held.`, intent: "verify" };
    const count = this.kitchen.verifyAllergy(resolved.table);
    if (!count) return { ok: false, spoken: `Chef verification did not release ${resolved.table}. The ticket stays held.`, intent: "verify" };
    for (const verification of open) {
      verification.chef_verification_status = "verified";
      verification.release_authorization = true;
      verification.state = "RELEASE_AUTHORIZED";
      this.record("chef_verification_completed", verification.ticket_id, verification.table_id, null, "chef", "CHEF_VERIFICATION_PENDING", "CHEF_VERIFIED");
      this.record("ticket_released", verification.ticket_id, verification.table_id, null, "chef", "CHEF_VERIFIED", "RELEASE_AUTHORIZED");
    }
    return { ok: true, spoken: `Chef verification recorded for ${resolved.table}. The allergy ticket may fire. This is not a guarantee the dish is allergen-free.`, intent: "verify" };
  }

  private repeat(actor: Actor): CommandResult {
    if (!this.lastInstruction) return { ok: false, spoken: "There is no instruction to repeat.", intent: "repeat" };
    this.record("instruction_repeated", null, null, null, actor, this.lastInstruction, this.lastInstruction);
    return this.command(actor, this.lastInstruction);
  }

  private resolveTable(table: string | undefined, allowPickup = false): { ok: true; table: string } | { ok: false; result: CommandResult } {
    if (!table) return { ok: false, result: { ok: false, spoken: "Which table?", intent: "unknown" } };
    const labels = [...new Set(this.kitchen.plates.filter((plate) => plate.status !== "void").map((plate) => plate.tableLabel))];
    const exact = labels.filter((label) => label.toLowerCase() === table.toLowerCase());
    if (exact.length === 1) return { ok: true, table: exact[0]! };
    if (allowPickup && table.toLowerCase() === "pickup") return { ok: true, table: "pickup" };
    const partial = labels.filter((label) => label.toLowerCase().startsWith(table.toLowerCase()));
    if (partial.length > 1) return { ok: false, result: { ok: false, spoken: `More than one table matches ${table}. Which table?`, intent: "unknown" } };
    return { ok: false, result: { ok: false, spoken: `I do not have table ${table} on the board.`, intent: "unknown" } };
  }

  private ticketIdFor(table: string): string | null {
    return this.tickets().find((ticket) => ticket.table === table)?.id ?? null;
  }

  private authorized(actor: Actor, intent: ChefIntent): boolean {
    if (intent.type === "waiting" || intent.type === "delayed" || intent.type === "status" || intent.type === "unknown") return true;
    return actor === "chef" || actor === "sous";
  }

  private openAllergy(ticket: { id: string; table: string }, plate: Plate): void {
    const verification: AllergyVerification = {
      ticket_id: ticket.id,
      table_id: ticket.table,
      allergy_type: plate.allergy ?? "allergy",
      required_stations: [plate.station],
      acknowledgment_records: [],
      chef_verification_status: "pending",
      release_authorization: false,
      state: "ALLERGY_RECORDED",
    };
    this.verifications.push(verification);
    this.record("allergy_detected", ticket.id, ticket.table, plate.station, "guest", null, plate.allergy);
    this.record("allergy_recorded", ticket.id, ticket.table, plate.station, "system", "ALLERGY_DETECTED", "ALLERGY_RECORDED");
    verification.state = "STATION_NOTIFICATION_PENDING";
  }

  private tablePace(table: string) {
    const plates = this.kitchen.plates.filter((plate) => plate.tableLabel === table && plate.status !== "void");
    const course = (name: string) => {
      const mine = plates.filter((plate) => plate.course === name);
      if (!mine.length) return "none";
      if (mine.every((plate) => plate.status === "served")) return "complete";
      if (mine.every((plate) => plate.status === "queued")) return "held";
      return "working";
    };
    const delayed = plates
      .filter((plate) => plate.status !== "served" && this.kitchen.now - plate.orderAt > plate.expectedCook + plate.expectedPlate)
      .map((plate) => `${plate.station} ${plate.spoken}`);
    const waiting = plates.filter((plate) => plate.status === "queued").map((plate) => `${plate.spoken} waiting on ${plate.station}`);
    const apps = course("app");
    const mains = course("main");
    const dessert = course("dessert");
    const unsynced = apps === "working" && mains === "working";
    const held = this.kitchen.heldTables.has(table);
    const spoken = [
      `Table ${table}'s appetizers are ${apps}.`,
      mains !== "none" ? `Mains are ${mains}.` : "",
      dessert !== "none" ? `Dessert is ${dessert}.` : "",
      delayed.length ? `Delayed: ${delayed.join(", ")}.` : "",
      waiting.length ? `Waiting: ${waiting.join(", ")}.` : "",
      unsynced ? "Courses are becoming unsynchronized." : "",
      held ? "The table is on hold." : "",
      "I will not fire the next course unless the chef says so.",
    ]
      .filter(Boolean)
      .join(" ");
    return { table, apps, mains, dessert, delayed, waiting, unsynced, held, spoken, recommendation: delayed.length ? "Check the delayed station." : "Keep the current course gate." };
  }

  private record(
    event_type: string,
    ticket_id: string | null,
    table_id: string | null,
    station_id: string | null,
    actor: Actor,
    previous_state: string | null,
    new_state: string | null,
  ): void {
    this.events.push({
      event_id: this.id("evt"),
      event_type,
      ticket_id,
      table_id,
      station_id,
      actor,
      timestamp: this.kitchen.now,
      previous_state,
      new_state,
      simulated: this.simulated,
    });
  }

  private id(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }
}

export function parseChef(text: string): ChefIntent {
  const raw = text.trim().replace(/[.!?]+$/g, "");
  const lower = raw.toLowerCase().replace(/\s+/g, " ");
  if (!lower) return { type: "unknown", text: raw };
  if (/^repeat( last instruction)?$/.test(lower)) return { type: "repeat" };
  if (/^what is delayed\??$/.test(lower) || /^what's delayed\??$/.test(lower)) return { type: "delayed" };
  const waiting = lower.match(/^what is waiting on ([a-z]+)\??$/);
  if (waiting?.[1]) return { type: "waiting", station: waiting[1] };
  const status = lower.match(/^how are we looking on table ([a-z0-9]+)\??$/);
  if (status?.[1]) return { type: "status", table: status[1] };
  const hold = lower.match(/^hold table(?: ([a-z0-9]+))?\b/);
  if (hold) return { type: "hold", table: hold[1] };
  const resume = lower.match(/^resume table(?: ([a-z0-9]+))?$/);
  if (resume) return { type: "resume", table: resume[1] };
  const fire = lower.match(/^fire table(?: ([a-z0-9]+))?(?: ([a-z]+))?$/);
  if (fire) return { type: "fire", table: fire[1], course: fire[2] ? COURSES[fire[2]] : undefined };
  const eighty = lower.match(/^(?:86|eighty[ -]?six)(?: (.+))?$/);
  if (eighty) return { type: "eightySix", item: eighty[1] };
  const cancel = lower.match(/^cancel ticket(?: ([a-z0-9-]+))?$/);
  if (cancel) return { type: "cancel", ticket: cancel[1] };
  const verify = lower.match(/^(?:verify allergy|chef verify|release allergy)(?: (?:on )?(?:table )?([a-z0-9]+))?$/);
  if (verify) return { type: "verify", table: verify[1] };
  return { type: "unknown", text: raw };
}

function tableFrom(text: string): string | null {
  return text.match(/table ([a-z0-9]+)/i)?.[1] ?? null;
}

function title(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
