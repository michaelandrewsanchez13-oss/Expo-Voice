import { EarpieceHub } from "../earpiece/hub.js";
import { isCookRole, type EarRole } from "../earpiece/roles.js";
import { Kitchen } from "../kitchen/engine.js";
import { KitchenIntel, parseChef, type Actor } from "../kitchen/intel.js";
import { loadCharcoalMenu, type StationId } from "../kitchen/menu.js";
import type { CanonicalOrder } from "../pos/order.js";

const DEMO_MENU = "restaurants/demo-kitchen.yaml";

export type ItemView = {
  id: string;
  name: string;
  station: string;
  cook: string;
  status: "queued" | "fired" | "heard" | "cooking" | "ready" | "sent" | "86";
  allergy: string | null;
  course: string;
};

export type TicketView = {
  id: string;
  number: number;
  table: string;
  source: CanonicalOrder["source"];
  elapsedSeconds: number;
  late: boolean;
  tone: "green" | "amber" | "red";
  holding: string | null;
  courses: string;
  pickup: string | null;
  held: boolean;
  allergyGate: string | null;
  items: ItemView[];
};

const GOAL_SECONDS = 15 * 60;

export class PassService {
  private seq = 140;
  private readonly ticketsStore: Array<{ id: string; number: number; table: string; source: CanonicalOrder["source"]; openedAt: number; plateIds: string[]; pickup: string | null }> = [];
  private readonly heard = new Set<string>();

  constructor(private kitchen: Kitchen, private cooks: Record<string, string>) {}

  bind(kitchen: Kitchen, cooks: Record<string, string>): void {
    this.kitchen = kitchen;
    this.cooks = cooks;
    this.ticketsStore.length = 0;
    this.heard.clear();
  }

  /** Rebuild tickets from a saved demo state without re-submitting to the kitchen. */
  restoreTickets(tickets: Array<{ id: string; number: number; table: string; source: CanonicalOrder["source"]; openedAt: number; plateIds: string[]; pickup: string | null }>, heard: string[], seq: number): void {
    this.ticketsStore.length = 0;
    this.ticketsStore.push(...structuredClone(tickets));
    this.heard.clear();
    for (const id of heard) this.heard.add(id);
    this.seq = seq;
  }

  exportTickets(): { tickets: Array<{ id: string; number: number; table: string; source: CanonicalOrder["source"]; openedAt: number; plateIds: string[]; pickup: string | null }>; heard: string[]; seq: number } {
    return { tickets: structuredClone(this.ticketsStore), heard: [...this.heard], seq: this.seq };
  }

  accept(order: CanonicalOrder): number {
    const number = ++this.seq;
    const id = `ticket-${number}`;
    const before = new Set(this.kitchen.plates.map((plate) => plate.id));
    const items = order.items.flatMap((item) => {
      const allergy = this.allergyFor(item.itemId, item.allergy);
      return Array.from({ length: item.quantity }, () => ({
        itemId: item.itemId,
        mods: item.mods,
        allergy,
      }));
    });
    const known = items.filter((item) => this.kitchen.menu.items.some((entry) => entry.id === item.itemId));
    if (!known.length) return number;
    this.kitchen.submit({
      tableId: id,
      tableLabel: order.table,
      wave: number,
      at: this.kitchen.now,
      fireNow: order.source === "takeout",
      items: known,
    });
    const created = this.kitchen.plates.filter((plate) => !before.has(plate.id));
    this.ticketsStore.push({
      id,
      number,
      table: order.table,
      source: order.source,
      openedAt: Date.now(),
      plateIds: created.map((plate) => plate.id),
      pickup: order.pickup ?? null,
    });
    return number;
  }

  markHeard(station: string): void {
    for (const plate of this.kitchen.plates) {
      if (plate.station === station && plate.status !== "void" && plate.status !== "served" && plate.status !== "queued") this.heard.add(plate.id);
    }
  }

  tickets(): Array<{ id: string; number: number; table: string; source: CanonicalOrder["source"]; plateIds: string[] }> {
    return this.ticketsStore.map((ticket) => ({ id: ticket.id, number: ticket.number, table: ticket.table, source: ticket.source, plateIds: ticket.plateIds }));
  }

  snapshot(now = Date.now()) {
    const goal = this.kitchen.menu.service.goalSeconds || GOAL_SECONDS;
    const cards = this.ticketsStore
      .map((ticket) => this.card(ticket, now, goal))
      .filter((card) => card.items.some((item) => item.status !== "sent" && item.status !== "86"));
    const elapsed = cards.map((card) => card.elapsedSeconds);
    const onPass = cards.flatMap((card) => card.items.filter((item) => item.status === "ready").map((item) => ({ ...item, table: card.table, number: card.number })));
    return {
      now,
      open: cards.length,
      averageSeconds: elapsed.length ? Math.round(elapsed.reduce((sum, value) => sum + value, 0) / elapsed.length) : 0,
      late: cards.filter((card) => card.late).length,
      goalSeconds: goal,
      tickets: cards,
      onPass,
    };
  }

  private card(
    ticket: { id: string; number: number; table: string; source: CanonicalOrder["source"]; openedAt: number; plateIds: string[]; pickup: string | null },
    now: number,
    goal: number,
  ): TicketView {
    const elapsedSeconds = Math.max(0, Math.round((now - ticket.openedAt) / 1000));
    const items = ticket.plateIds
      .map((id) => this.kitchen.plates.find((plate) => plate.id === id))
      .filter((plate): plate is NonNullable<typeof plate> => Boolean(plate))
      .map((plate) => this.item(plate));
    const open = items.filter((item) => item.status !== "sent" && item.status !== "86");
    const waiting = [...open].sort((a, b) => rank(a.status) - rank(b.status));
    const holder = waiting.find((item) => item.allergy && rank(item.status) <= rank("fired")) ?? waiting[0];
    const late = elapsedSeconds >= goal && open.length > 0;
    return {
      id: ticket.id,
      number: ticket.number,
      table: ticket.table,
      source: ticket.source,
      elapsedSeconds,
      late,
      tone: elapsedSeconds >= goal ? "red" : elapsedSeconds >= goal * 0.7 ? "amber" : "green",
      holding: this.kitchen.heldTables.has(ticket.table) ? `Chef hold on table ${ticket.table}` : holder ? `${holder.cook} on ${holder.station}` : null,
      courses: courseSummary(items),
      pickup: ticket.pickup,
      held: this.kitchen.heldTables.has(ticket.table),
      allergyGate: allergyGate(items, this.kitchen),
      items,
    };
  }

  private item(plate: { id: string; spoken: string; station: StationId; status: string; allergy: string | null; course: string }): ItemView {
    return {
      id: plate.id,
      name: plate.spoken,
      station: plate.station,
      cook: this.cooks[plate.station] ?? "Open",
      status: displayStatus(plate.status, this.heard.has(plate.id)),
      allergy: plate.allergy,
      course: plate.course,
    };
  }

  private allergyFor(itemId: string, allergy: string | null): string | null {
    if (!allergy) return null;
    const item = this.kitchen.menu.items.find((entry) => entry.id === itemId);
    if (!item) return null;
    return item.allergens.some((name) => name.toLowerCase() === allergy.toLowerCase()) ? allergy : null;
  }
}

function displayStatus(status: string, heard: boolean): ItemView["status"] {
  if (status === "void") return "86";
  if (status === "served") return "sent";
  if (status === "pass") return "ready";
  if (status === "cooking") return heard ? "cooking" : "fired";
  if (heard) return "heard";
  return "queued";
}

function courseSummary(items: ItemView[]): string {
  const label = (course: string, name: string) => {
    const mine = items.filter((item) => item.course === course && item.status !== "86");
    if (!mine.length) return null;
    if (mine.every((item) => item.status === "sent")) return `${name} cleared`;
    if (mine.every((item) => item.status === "queued")) return `${name} held`;
    return `${name} firing`;
  };
  return [label("app", "Apps"), label("main", "Mains"), label("dessert", "Dessert")].filter(Boolean).join(" · ");
}

function rank(status: ItemView["status"]): number {
  return { queued: 0, fired: 1, heard: 2, cooking: 3, ready: 4, sent: 5, "86": 6 }[status];
}

function allergyGate(items: ItemView[], kitchen: Kitchen): string | null {
  const allergy = items.find((item) => item.allergy && item.status !== "sent" && item.status !== "86");
  if (!allergy) return null;
  const plate = kitchen.plates.find((entry) => entry.id === allergy.id);
  if (!plate?.allergy) return null;
  if (!plate.acked) return "Waiting on station receipt";
  if (!plate.chefVerified) return "Waiting on chef verification";
  return "Chef verified";
}

export class ServiceDesk {
  kitchen: Kitchen;
  earpiece: EarpieceHub;
  pass: PassService;
  intel: KitchenIntel;
  readonly intake = { accept: (order: CanonicalOrder) => this.acceptPos(order) };
  private clock: ReturnType<typeof setInterval> | null = null;

  constructor(voice = process.env.EXPO_TTS_VOICE?.trim() || "en-US-Neural2-F", menuFile = DEMO_MENU) {
    this.kitchen = new Kitchen(loadCharcoalMenu(menuFile), "expo");
    this.kitchen.voiceAck = true;
    this.kitchen.chefReleaseRequired = true;
    this.earpiece = new EarpieceHub(this.kitchen, voice, demoPlan());
    this.pass = new PassService(this.kitchen, this.earpiece.plan.assignments);
    this.intel = new KitchenIntel(this.kitchen, this.earpiece, () => this.pass.tickets());
    this.wire();
  }

  reset(): void {
    const voice = this.earpiece.voiceName;
    this.kitchen = new Kitchen(loadCharcoalMenu(DEMO_MENU), "expo");
    this.kitchen.voiceAck = true;
    this.kitchen.chefReleaseRequired = true;
    this.earpiece = new EarpieceHub(this.kitchen, voice, demoPlan());
    this.pass.bind(this.kitchen, this.earpiece.plan.assignments);
    this.intel.bind(this.kitchen, this.earpiece, () => this.pass.tickets());
    this.wire();
  }

  tickets() {
    return this.pass.tickets();
  }

  clearCourse(table: string, course: string): number {
    const cleared = this.kitchen.clearCourse(table, course);
    this.intel.events.push({
      event_id: `evt-clear-${this.kitchen.now}`,
      event_type: "course_completed",
      ticket_id: null,
      table_id: table,
      station_id: null,
      actor: "chef",
      timestamp: this.kitchen.now,
      previous_state: course,
      new_state: "cleared",
      simulated: true,
    });
    return cleared;
  }

  hold(table: string, text: string): string[] {
    return this.intel.command("chef", text.startsWith("Hold") ? text : `Hold table ${table}, still on apps.`).stations ?? [];
  }

  command(actor: Actor, text: string) {
    return this.intel.command(actor, text);
  }

  acceptPos(order: CanonicalOrder): number {
    const before = new Set(this.pass.tickets().map((ticket) => ticket.id));
    const number = this.pass.accept(order);
    const created = this.pass.tickets().find((ticket) => !before.has(ticket.id));
    if (created) this.intel.noteTicket(created);
    return number;
  }

  hear(role: EarRole, text: string): { reply: string; command: string } {
    if (role === "exec" || role === "sous") {
      const intent = parseChef(text);
      if (intent.type !== "unknown") {
        const result = this.intel.command(role === "exec" ? "chef" : "sous", text);
        return { reply: result.spoken, command: result.intent };
      }
      this.earpiece.chef(role, "all", text, this.kitchen.now);
      return { reply: "Sent to the line.", command: "note" };
    }
    const result = this.earpiece.hear(role, text, this.kitchen.now);
    if (isCookRole(role)) this.pass.markHeard(role);
    if (result.command.type === "ack") {
      this.intel.acknowledge(role, this.kitchen.now);
      this.advance(15);
    }
    return { reply: result.reply, command: result.command.type };
  }

  advance(seconds: number): void {
    this.kitchen.advanceTo(this.kitchen.now + seconds);
    this.earpiece.step(this.kitchen.now);
    this.intel.escalateMissing(this.kitchen.now);
  }

  private wire(): void {
    this.earpiece.onInstruction = (station, original, translated, priority) => {
      this.intel.noteInstruction(station, original, translated, priority);
    };
  }

  startClock(): void {
    if (this.clock) return;
    this.clock = setInterval(() => this.advance(1), 1000);
    this.clock.unref?.();
  }
}

function demoPlan() {
  const plan = {
    assignments: {
      konro: "Luis",
      fry: "Aiko",
      wok: "Ben",
      grill: "Luis",
      saute: "Aiko",
      cold: "Priya",
      pastry: "Noor",
      bar: "Elena",
      pass: "Sam",
      sous: "Chris",
      exec: "Michael",
    },
    prep: {
      konro: "Grill is hot.",
      fry: "Pans are hot.",
      wok: "Pans are hot.",
      grill: "Grill is hot. Salt the board.",
      saute: "Pans are hot.",
      cold: "Cucumbers are down. You are the Spanish station.",
      pastry: "Dessert is plated to order.",
      bar: "Elena is the voice on every ear.",
    },
    vips: ["Table 4, anniversary"],
    specials: ["Miso black cod"],
    eightySix: [],
    notes: "Apps first. Mains when the apps are cleared. One earbud. Elena is in every ear.",
  };
  return plan;
}
