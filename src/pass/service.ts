import { EarpieceHub } from "../earpiece/hub.js";
import { isCookRole, type EarRole } from "../earpiece/roles.js";
import { Kitchen } from "../kitchen/engine.js";
import { loadCharcoalMenu, type StationId } from "../kitchen/menu.js";
import type { CanonicalOrder } from "../pos/order.js";

export type ItemView = {
  id: string;
  name: string;
  station: string;
  cook: string;
  status: "queued" | "fired" | "heard" | "cooking" | "ready" | "sent" | "86";
  allergy: string | null;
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
  items: ItemView[];
};

const GOAL_SECONDS = 15 * 60;

export class PassService {
  private seq = 140;
  private readonly tickets: Array<{ id: string; number: number; table: string; source: CanonicalOrder["source"]; openedAt: number; plateIds: string[] }> = [];
  private readonly heard = new Set<string>();

  constructor(private kitchen: Kitchen, private cooks: Record<string, string>) {}

  bind(kitchen: Kitchen, cooks: Record<string, string>): void {
    this.kitchen = kitchen;
    this.cooks = cooks;
    this.tickets.length = 0;
    this.heard.clear();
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
      items: known,
    });
    const created = this.kitchen.plates.filter((plate) => !before.has(plate.id));
    this.tickets.push({ id, number, table: order.table, source: order.source, openedAt: Date.now(), plateIds: created.map((plate) => plate.id) });
    return number;
  }

  markHeard(station: string): void {
    for (const plate of this.kitchen.plates) {
      if (plate.station === station && plate.status !== "void" && plate.status !== "served") this.heard.add(plate.id);
    }
  }

  snapshot(now = Date.now()) {
    const goal = this.kitchen.menu.service.goalSeconds || GOAL_SECONDS;
    const cards = this.tickets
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

  private card(ticket: { id: string; number: number; table: string; source: CanonicalOrder["source"]; openedAt: number; plateIds: string[] }, now: number, goal: number): TicketView {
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
      holding: holder ? `${holder.cook} on ${holder.station}` : null,
      items,
    };
  }

  private item(plate: { id: string; spoken: string; station: StationId; status: string; allergy: string | null }): ItemView {
    return {
      id: plate.id,
      name: plate.spoken,
      station: plate.station,
      cook: this.cooks[plate.station] ?? "Open",
      status: displayStatus(plate.status, this.heard.has(plate.id)),
      allergy: plate.allergy,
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

function rank(status: ItemView["status"]): number {
  return { queued: 0, fired: 1, heard: 2, cooking: 3, ready: 4, sent: 5, "86": 6 }[status];
}

export class ServiceDesk {
  kitchen: Kitchen;
  earpiece: EarpieceHub;
  pass: PassService;
  readonly intake = { accept: (order: CanonicalOrder) => this.pass.accept(order) };

  constructor(voice = process.env.EXPO_TTS_VOICE?.trim() || "en-US-Neural2-F") {
    this.kitchen = new Kitchen(loadCharcoalMenu(), "expo");
    this.kitchen.voiceAck = true;
    this.earpiece = new EarpieceHub(this.kitchen, voice);
    this.pass = new PassService(this.kitchen, this.earpiece.plan.assignments);
  }

  reset(): void {
    const voice = this.earpiece.voiceName;
    this.kitchen = new Kitchen(loadCharcoalMenu(), "expo");
    this.kitchen.voiceAck = true;
    this.earpiece = new EarpieceHub(this.kitchen, voice);
    this.pass.bind(this.kitchen, this.earpiece.plan.assignments);
  }

  acceptPos(order: CanonicalOrder): number {
    return this.pass.accept(order);
  }

  hear(role: EarRole, text: string): { reply: string; command: string } {
    const result = this.earpiece.hear(role, text, this.kitchen.now);
    if (isCookRole(role)) this.pass.markHeard(role);
    if (result.command.type === "ack") this.kitchen.advanceTo(this.kitchen.now + 45);
    return { reply: result.reply, command: result.command.type };
  }

  advance(seconds: number): void {
    this.kitchen.advanceTo(this.kitchen.now + seconds);
  }
}
