import type { Kitchen, PassEvent } from "../kitchen/engine.js";
import type { StationId } from "../kitchen/menu.js";
import { Pacer, type PacePriority } from "./pace.js";
import { parseCook, type CookCommand } from "./parse.js";
import { COOK_ROLES, EAR_ROLES, audience, isCookRole, isEarRole, type CookRole, type EarRole } from "./roles.js";
import { toSpanishKitchen } from "./spanish.js";

export type EarLine = { at: number; text: string; kind: string };

export type ServicePlan = {
  assignments: Record<EarRole, string>;
  prep: Record<CookRole, string>;
  vips: string[];
  specials: string[];
  eightySix: string[];
  notes: string;
};

type OpenAllergy = {
  station: CookRole;
  table: string;
  at: number;
  repeated: boolean;
  escalated: boolean;
  acked: boolean;
  armed: boolean;
  latency: number | null;
};

type Speaker = (text: string, interruptible: boolean) => void;

const REPEAT_AT = 20;
const ESCALATE_AT = 40;

export class EarpieceHub {
  readonly logs: Record<EarRole, EarLine[]> = emptyLogs();

  restoreLogs(saved: Partial<Record<EarRole, EarLine[]>> | undefined): void {
    if (!saved) return;
    for (const role of Object.keys(this.logs) as EarRole[]) {
      if (Array.isArray(saved[role])) this.logs[role] = structuredClone(saved[role]!);
    }
  }
  readonly plan: ServicePlan;
  readonly pacer = new Pacer();
  readonly eightySixed: string[] = [];
  readonly ackLatencies: number[] = [];
  escalations = 0;
  gapSeconds = 0;
  autoReply: { rng: () => number; miss: number; never: number } | null = null;
  onInstruction?: (station: EarRole, original: string, translated: string, priority: PacePriority) => void;
  private readonly speakers = new Map<EarRole, Set<Speaker>>();
  private readonly allergies: OpenAllergy[] = [];
  private readonly replies: { at: number; role: EarRole; text: string }[] = [];
  private now = 0;

  constructor(
    public kitchen: Kitchen,
    readonly voiceName = "en-US-Neural2-F",
    plan?: ServicePlan,
  ) {
    this.plan = plan ?? defaultPlan();
    this.kitchen.onPass = (event) => this.ingest(event);
  }

  connect(role: EarRole, speaker: Speaker): void {
    const set = this.speakers.get(role) ?? new Set<Speaker>();
    set.add(speaker);
    this.speakers.set(role, set);
  }

  disconnect(role: EarRole, speaker: Speaker): void {
    this.speakers.get(role)?.delete(speaker);
  }

  ingest(event: PassEvent): void {
    const roles = earsFor(event);
    const priority: PacePriority = event.level === "fire" || event.level === "pickup" ? "routine" : "urgent";
    for (const role of roles) this.queue(role, event.text, priority);
    if (event.level === "allergy" && event.table) {
      for (const station of event.stations) {
        if (!isCookRole(station)) continue;
        this.allergies.push({ station, table: event.table, at: event.at, repeated: false, escalated: false, acked: false, armed: false, latency: null });
      }
    }
    this.flush(event.at);
  }

  hear(role: EarRole, text: string, at = this.now): { command: CookCommand; reply: string } {
    this.pacer.setHearing(role, true);
    const command = parseCook(text);
    const reply = this.apply(role, command, at);
    this.pacer.setHearing(role, false);
    this.note(role, at, `You: ${text}`, "reply");
    this.flush(at);
    return { command, reply };
  }

  chef(from: "exec" | "sous", targets: EarRole[] | "all", text: string, at = this.now): void {
    const who = from === "exec" ? "Chef" : "Sous";
    const urgent = /allergy|86|eighty|refire|rush/i.test(text);
    for (const role of audience(targets)) this.pacer.push(role, `${who}: ${text}`, urgent ? "urgent" : "routine");
    this.flush(at);
  }

  holdTable(table: string, text: string, at = this.now): EarRole[] {
    const stations = new Set(
      this.kitchen.plates
        .filter((plate) => plate.tableLabel === table && plate.status !== "void" && plate.status !== "served")
        .map((plate) => plate.station),
    );
    const roles = [...stations].filter((station): station is CookRole => isCookRole(station));
    for (const role of roles) this.queue(role, text, "urgent");
    this.flush(at);
    return roles;
  }

  announce(text: string, at = this.now): void {
    for (const role of EAR_ROLES) this.queue(role, text, "urgent");
    this.flush(at);
  }

  languageFor(role: EarRole): "en" | "es" {
    if (!isCookRole(role)) return "en";
    const station = this.kitchen.menu.stations.find((entry) => entry.id === role);
    return station?.language === "es" ? "es" : "en";
  }

  private queue(role: EarRole, text: string, priority: PacePriority): void {
    const translated = this.languageFor(role) === "es" ? toSpanishKitchen(text) : text;
    this.onInstruction?.(role, text, translated, priority);
    this.pacer.push(role, translated, priority);
  }

  lineup(at = this.now): void {
    for (const role of EAR_ROLES) this.note(role, at, lineupLine(this.plan, role), "lineup");
  }

  step(now: number): void {
    this.now = now;
    this.armReplies();
    for (let index = this.replies.length - 1; index >= 0; index -= 1) {
      const reply = this.replies[index];
      if (!reply || reply.at > now) continue;
      this.replies.splice(index, 1);
      this.hear(reply.role, reply.text, reply.at);
    }
    for (const open of this.allergies) {
      if (open.acked) continue;
      if (!open.repeated && now - open.at >= REPEAT_AT) {
        open.repeated = true;
        this.queue(open.station, `Again. ALLERGY table ${open.table}. Answer back.`, "urgent");
        this.queue("sous", `${label(open.station)} has not answered table ${open.table}.`, "urgent");
      }
      if (!open.escalated && now - open.at >= ESCALATE_AT) {
        open.escalated = true;
        this.escalations += 1;
        this.queue("sous", `Sous, ${open.station} has not answered the allergy on table ${open.table}.`, "urgent");
        this.queue("exec", `Chef, ${open.station} has not acknowledged the allergy alert for table ${open.table}. The ticket remains held.`, "urgent");
        this.replies.push({ at: now + 10, role: "sous", text: "heard" });
      }
    }
    this.flush(now);
  }

  private armReplies(): void {
    const auto = this.autoReply;
    if (!auto) return;
    for (const open of this.allergies) {
      if (open.armed || open.acked) continue;
      open.armed = true;
      const roll = auto.rng();
      if (roll < auto.never) continue;
      const delay = 4 + Math.floor(auto.rng() * 11);
      if (roll < auto.never + auto.miss) this.replies.push({ at: open.at + REPEAT_AT + 4, role: open.station, text: "heard" });
      else this.replies.push({ at: open.at + delay, role: open.station, text: "heard" });
    }
  }

  flush(at: number): void {
    this.now = at;
    for (const role of EAR_ROLES) {
      let guard = 0;
      while (guard < 8) {
        const text = this.pacer.take(role, at, this.gapSeconds);
        if (!text) break;
        this.deliver(role, at, text, text.startsWith("ALLERGY") || text.includes("86") ? "urgent" : "call");
        if (this.gapSeconds > 0) break;
        guard += 1;
      }
    }
  }

  snapshot() {
    return {
      now: this.now,
      voice: this.voiceName,
      voiceGender: "female",
      escalations: this.escalations,
      eightySixed: this.eightySixed,
      ackLatencies: this.ackLatencies,
      plan: this.plan,
      logs: this.logs,
      connected: EAR_ROLES.filter((role) => (this.speakers.get(role)?.size ?? 0) > 0),
    };
  }

  private apply(role: EarRole, command: CookCommand, at: number): string {
    if (command.type === "ack") return this.ack(role, at);
    if (command.type === "extend") return this.extend(role, command.minutes, command.table, at);
    if (command.type === "86") return this.eightySix(command.item, at);
    if (command.type === "refire") return this.refire(command.table, command.item, at);
    if (command.type === "behind") {
      const where = command.table ? ` table ${command.table}` : "";
      this.pacer.push("pass", `${label(role)} is behind${where}.`, "urgent");
      return `${label(role)} behind. Pass has it.`;
    }
    return "Say heard, eighty-six, refire, or how many minutes you need.";
  }

  private ack(role: EarRole, at: number): string {
    const stations: CookRole[] = isCookRole(role)
      ? [role]
      : this.allergies.filter((open) => !open.acked && open.escalated).map((open) => open.station);
    let count = 0;
    for (const station of new Set(stations)) {
      count += this.kitchen.ackAllergy(station);
      for (const open of this.allergies) {
        if (open.station !== station || open.acked) continue;
        open.acked = true;
        open.latency = Math.max(0, at - open.at);
        this.ackLatencies.push(open.latency);
      }
    }
    if (!count && isCookRole(role)) return "Heard.";
    if (!count) return "Nothing open to answer.";
    if (this.kitchen.chefReleaseRequired) {
      return "Heard. Receipt confirmed. The ticket stays held until the chef verifies. This does not mean the plate is allergen-safe.";
    }
    return "Heard. Allergy is released.";
  }

  private extend(role: EarRole, minutes: number, table: string | undefined, at: number): string {
    if (!isCookRole(role)) return "Say the minutes from the station line.";
    const touched = this.kitchen.extend(role, minutes * 60, table);
    const where = table ? ` table ${table}` : "";
    this.pacer.push("pass", `${label(role)} needs ${minutes} minutes${where}.`, "urgent");
    this.flush(at);
    return touched ? `${minutes} minutes${where}. Pass knows.` : `No plates${where} on ${label(role)}.`;
  }

  private eightySix(spoken: string, at: number): string {
    const item = findItem(this.kitchen, spoken);
    if (!item) return `I don't have ${spoken} on the board.`;
    this.kitchen.eightySix(item.id, at);
    if (!this.eightySixed.includes(item.name)) this.eightySixed.push(item.name);
    return `86 ${item.call ?? item.name}. The board and the voice host have it.`;
  }

  private refire(table: string, item: string | undefined, at: number): string {
    const plate = this.kitchen.plates.find((entry) => {
      if (entry.tableLabel.toLowerCase() !== table.toLowerCase()) return false;
      if (entry.status !== "cooking" && entry.status !== "pass") return false;
      if (!item) return true;
      const needle = item.toLowerCase();
      return entry.spoken.toLowerCase().includes(needle) || entry.name.toLowerCase().includes(needle);
    });
    if (!plate || !this.kitchen.refire(plate.id, at)) return `Nothing to refire on table ${table}.`;
    return `Refire table ${plate.tableLabel} ${plate.spoken}.`;
  }

  private deliver(role: EarRole, at: number, text: string, kind: string): void {
    this.note(role, at, text, kind);
    const interruptible = !text.includes("ALLERGY") && !text.startsWith("86");
    for (const speaker of this.speakers.get(role) ?? []) speaker(text, interruptible);
  }

  private note(role: EarRole, at: number, text: string, kind: string): void {
    this.logs[role].push({ at, text, kind });
  }
}

export function earsFor(event: PassEvent): EarRole[] {
  if (event.level === "86" || event.level === "vip") return [...EAR_ROLES];
  const cooks = event.stations.filter((station): station is CookRole => isCookRole(station));
  if (event.level === "allergy") return unique([...cooks, "pass", "sous", "exec"]);
  return unique([...cooks, "pass"]);
}

export function defaultPlan(): ServicePlan {
  return {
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
      grill: "Grill is hot. Salt the wagyu board.",
      saute: "Pans are hot. Two saute pans.",
      konro: "Binchotan is lit. Salt the wagyu board. Fourteen sticks.",
      fry: "Oil at 350. Chili crisp is full. Two baskets.",
      wok: "Broth is hot. Two burners.",
      cold: "Cucumbers are down. Ponzu is in the tin. You are the only cold cook.",
      pastry: "Mochi is portioned. Soft serve is spinning.",
      bar: "Glassware is cold. Fino and the junmai are open.",
    },
    vips: ["Table 4, anniversary, 7:15"],
    specials: ["Date and bacon, Coachella Valley Medjool"],
    eightySix: [],
    notes: "Share plates. Dessert only when they ask. One earbud. The other ear stays open.",
  };
}

export function lineupLine(plan: ServicePlan, role: EarRole): string {
  const name = plan.assignments[role];
  const prep = isCookRole(role) ? plan.prep[role] : "You hear the room, not every skewer.";
  const eightysix = plan.eightySix.length ? plan.eightySix.join(", ") : "nothing";
  return `${label(role)}, this is ${name}. ${prep} VIP: ${plan.vips.join(". ")}. Special: ${plan.specials.join(". ")}. 86: ${eightysix}. ${plan.notes}`;
}

export function playPeak(hub: EarpieceHub): void {
  hub.kitchen.voiceAck = true;
  hub.lineup(0);
  hub.kitchen.submit({
    tableId: "t12",
    tableLabel: "12",
    wave: 0,
    at: 0,
    items: [
      { itemId: "wagyu" },
      { itemId: "wagyu" },
      { itemId: "tsukune" },
      { itemId: "cucumber", allergy: "sesame" },
      { itemId: "shio-ramen" },
    ],
  });
  hub.kitchen.advanceTo(90);
  hub.chef("exec", ["cold"], "Slow down table 12, they're still on drinks.", 95);
  hub.announce("Big party seated, table 20, eight guests.", 100);
  hub.flush(100);
}

function findItem(kitchen: Kitchen, spoken: string) {
  const needle = spoken.toLowerCase().replace(/^the /, "").trim();
  return (
    kitchen.menu.items.find((item) => item.id === needle || item.name.toLowerCase() === needle || (item.call ?? "").toLowerCase() === needle) ??
    kitchen.menu.items.find((item) => {
      const call = (item.call ?? item.name).toLowerCase();
      return call.includes(needle) || needle.includes(call);
    })
  );
}

function emptyLogs(): Record<EarRole, EarLine[]> {
  const logs = {} as Record<EarRole, EarLine[]>;
  for (const role of EAR_ROLES) logs[role] = [];
  return logs;
}

function unique(roles: EarRole[]): EarRole[] {
  return [...new Set(roles)];
}

function label(role: EarRole): string {
  if (role === "exec") return "Chef";
  if (role === "sous") return "Sous";
  if (role === "pass") return "Pass";
  return role.charAt(0).toUpperCase() + role.slice(1);
}

export function roleFromUnknown(value: unknown): EarRole | null {
  return typeof value === "string" && isEarRole(value) ? value : null;
}

export function cookStations(): readonly StationId[] {
  return COOK_ROLES;
}
