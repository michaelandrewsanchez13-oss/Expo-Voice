import type { CharcoalMenu, StationId } from "./menu.js";
import { itemById } from "./menu.js";

export type PlateStatus = "queued" | "cooking" | "pass" | "served" | "void";

export type Plate = {
  id: string;
  tableId: string;
  tableLabel: string;
  itemId: string;
  name: string;
  spoken: string;
  station: StationId;
  course: string;
  wave: number;
  orderAt: number;
  expectedCook: number;
  expectedPlate: number;
  cookSeconds: number;
  mods: string[];
  allergy: string | null;
  acked: boolean;
  chefVerified: boolean;
  vip: boolean;
  birthday: boolean;
  rush: boolean;
  status: PlateStatus;
  fireAt: number | null;
  readyAt: number | null;
  servedAt: number | null;
  refires: number;
  voidReason: string | null;
  warned: boolean;
};

export type Callout = {
  at: number;
  level: "fire" | "pickup" | "risk" | "allergy" | "86" | "refire" | "vip";
  text: string;
};

export type PassEvent = {
  at: number;
  level: Callout["level"];
  text: string;
  stations: StationId[];
  table?: string;
  allergy?: string | null;
};

export type PassSpeaker = {
  enabled: boolean;
  voice: string;
  speak: (text: string) => void;
};

export type PolicyName = "expo" | "fifo";

export type TicketInput = {
  tableId: string;
  tableLabel: string;
  wave: number;
  at: number;
  vip?: boolean;
  birthday?: boolean;
  rush?: boolean;
  /** Takeout and a chef course call skip the app-then-main gate. */
  fireNow?: boolean;
  items: { itemId: string; mods?: string[]; allergy?: string | null }[];
};

const TICK = 15;

export class Kitchen {
  readonly plates: Plate[] = [];
  readonly callouts: Callout[] = [];
  readonly onHand: Record<string, number>;
  now = 0;
  draining = false;
  /** When true, an allergy plate stays queued until ackAllergy. The service sim still auto-acks. */
  voiceAck = false;
  /** When true, station acknowledgment is receipt only. Chef verification is required before release. */
  chefReleaseRequired = false;
  readonly heldTables = new Set<string>();
  readonly releasedCourses = new Set<string>();
  onPass?: (event: PassEvent) => void;
  readonly events: PassEvent[] = [];
  private readonly busy: Record<string, number> = {};
  private readonly queues: Record<string, Plate[]> = {};
  private readonly announced = new Set<string>();
  private firedThisTick: Plate[] = [];
  private pickupThisTick: Plate[] = [];

  constructor(
    readonly menu: CharcoalMenu,
    readonly policy: PolicyName,
    readonly speaker: PassSpeaker = {
      enabled: menu.voice.enabled,
      voice: `${menu.voice.gender}:${menu.voice.name}`,
      speak: () => undefined,
    },
  ) {
    this.onHand = Object.fromEntries(menu.items.map((item) => [item.id, item.onHand]));
    for (const station of menu.stations) {
      this.busy[station.id] = 0;
      this.queues[station.id] = [];
    }
  }

  /** Plain-data snapshot of the live board for persistence across restarts. */
  exportState(): Record<string, unknown> {
    return {
      plates: structuredClone(this.plates),
      callouts: structuredClone(this.callouts),
      onHand: { ...this.onHand },
      now: this.now,
      draining: this.draining,
      heldTables: [...this.heldTables],
      releasedCourses: [...this.releasedCourses],
      events: structuredClone(this.events),
      queues: Object.fromEntries(Object.entries(this.queues).map(([station, list]) => [station, list.map((plate) => plate.id)])),
      announced: [...this.announced],
      busy: { ...this.busy },
    };
  }

  restoreState(saved: Record<string, unknown>): void {
    const plates = Array.isArray(saved.plates) ? (structuredClone(saved.plates) as Plate[]) : [];
    this.plates.length = 0;
    this.plates.push(...plates);
    const byId = new Map(this.plates.map((plate) => [plate.id, plate]));
    this.callouts.length = 0;
    if (Array.isArray(saved.callouts)) this.callouts.push(...(saved.callouts as Callout[]));
    if (saved.onHand && typeof saved.onHand === "object") Object.assign(this.onHand, saved.onHand);
    this.now = typeof saved.now === "number" ? saved.now : 0;
    this.draining = Boolean(saved.draining);
    this.heldTables.clear();
    for (const table of Array.isArray(saved.heldTables) ? (saved.heldTables as string[]) : []) this.heldTables.add(table);
    this.releasedCourses.clear();
    for (const course of Array.isArray(saved.releasedCourses) ? (saved.releasedCourses as string[]) : []) this.releasedCourses.add(course);
    this.events.length = 0;
    if (Array.isArray(saved.events)) this.events.push(...(saved.events as PassEvent[]));
    const queues = (saved.queues ?? {}) as Record<string, string[]>;
    for (const station of Object.keys(this.queues)) {
      this.queues[station] = (queues[station] ?? []).map((id) => byId.get(id)).filter((plate): plate is Plate => Boolean(plate));
    }
    this.announced.clear();
    for (const id of Array.isArray(saved.announced) ? (saved.announced as string[]) : []) this.announced.add(id);
    if (saved.busy && typeof saved.busy === "object") Object.assign(this.busy, saved.busy);
  }

  submit(input: TicketInput): Plate[] {
    const created: Plate[] = [];
    for (const [index, line] of input.items.entries()) {
      const spec = itemById(this.menu, line.itemId);
      const plate: Plate = {
        id: `${input.tableId}:w${input.wave}:${index}:${line.itemId}`,
        tableId: input.tableId,
        tableLabel: input.tableLabel,
        itemId: spec.id,
        name: spec.name,
        spoken: spec.call ?? spec.name,
        station: spec.station,
        course: spec.course,
        wave: input.wave,
        orderAt: input.at,
        expectedCook: spec.cookSeconds,
        expectedPlate: spec.plateSeconds,
        cookSeconds: spec.cookSeconds,
        mods: line.mods ?? [],
        allergy: line.allergy ?? null,
        acked: !line.allergy,
        chefVerified: !line.allergy,
        vip: Boolean(input.vip),
        birthday: Boolean(input.birthday),
        rush: Boolean(input.rush || input.fireNow),
        status: "queued",
        fireAt: null,
        readyAt: null,
        servedAt: null,
        refires: 0,
        voidReason: null,
        warned: false,
      };
      if (this.plates.some((existing) => existing.id === plate.id)) {
        throw new Error(`Duplicate plate ${plate.id}`);
      }
      if ((this.onHand[spec.id] ?? 0) <= 0) {
        plate.status = "void";
        plate.voidReason = "86";
        const line = `86 ${plateSpoken(spec)}. Table ${input.tableLabel}, tell the server.`;
        this.say(input.at, "86", line);
        this.emit({ at: input.at, level: "86", text: line, stations: this.allStations(), table: input.tableLabel });
      } else {
        this.onHand[spec.id] -= 1;
        this.queues[spec.station].push(plate);
        if (plate.allergy) {
          const line = `ALLERGY table ${input.tableLabel}, ${plate.allergy}, ${plate.spoken}. ${this.stationName(spec.station)}, answer back.`;
          this.say(input.at, "allergy", line);
          this.emit({ at: input.at, level: "allergy", text: line, stations: [spec.station], table: input.tableLabel, allergy: plate.allergy });
        }
        if ((plate.vip || plate.birthday) && !this.announced.has(input.tableId)) {
          this.announced.add(input.tableId);
          const line = `${plate.birthday ? "Birthday" : "VIP"} table ${input.tableLabel}.`;
          this.say(input.at, "vip", line);
          this.emit({ at: input.at, level: "vip", text: line, stations: this.allStations(), table: input.tableLabel });
        }
      }
      this.plates.push(plate);
      created.push(plate);
    }
    return created;
  }

  eightySix(itemId: string, at = this.now): void {
    const spec = itemById(this.menu, itemId);
    this.onHand[itemId] = 0;
    const queue = this.queues[spec.station];
    for (const plate of queue.filter((entry) => entry.itemId === itemId && entry.status === "queued")) {
      plate.status = "void";
      plate.voidReason = "86";
    }
    this.queues[spec.station] = queue.filter((plate) => plate.status === "queued");
    const line = `86 ${plateSpoken(spec)}. Do not fire another.`;
    this.say(at, "86", line);
    this.emit({ at, level: "86", text: line, stations: this.allStations() });
  }

  refire(plateId: string, at = this.now): boolean {
    const plate = this.plates.find((entry) => entry.id === plateId && (entry.status === "cooking" || entry.status === "pass"));
    if (!plate) return false;
    if (plate.status === "cooking") this.busy[plate.station] = Math.max(0, this.busy[plate.station] - 1);
    plate.status = "queued";
    plate.fireAt = null;
    plate.readyAt = null;
    plate.servedAt = null;
    plate.refires += 1;
      plate.acked = plate.allergy ? false : true;
      plate.chefVerified = plate.allergy ? false : true;
    this.queues[plate.station].push(plate);
    const line = `Refire table ${plate.tableLabel} ${plate.spoken}, ${this.stationName(plate.station)}.`;
    this.say(at, "refire", line);
    this.emit({ at, level: "refire", text: line, stations: [plate.station], table: plate.tableLabel, allergy: plate.allergy });
    if (plate.allergy) {
      const again = `ALLERGY refire table ${plate.tableLabel}, ${plate.allergy}, ${plate.spoken}. Answer back.`;
      this.say(at, "allergy", again);
      this.emit({ at, level: "allergy", text: again, stations: [plate.station], table: plate.tableLabel, allergy: plate.allergy });
    }
    return true;
  }

  advanceTo(target: number): void {
    while (this.now < target) {
      this.now = Math.min(this.now + TICK, target);
      this.tick();
    }
  }

  drain(limit: number): void {
    this.draining = true;
    let guard = 0;
    while (this.working() && this.now < limit && guard < 2000) {
      this.now += TICK;
      this.tick();
      guard += 1;
    }
  }

  snapshot() {
    return {
      now: this.now,
      clock: clockLabel(this.now),
      voice: this.speaker.voice,
      voiceEnabled: this.speaker.enabled,
      stations: this.menu.stations.map((station) => ({
        id: station.id,
        name: station.name,
        capacity: station.capacity,
        busy: this.busy[station.id] ?? 0,
        queue: this.queues[station.id].map((plate) => this.viewPlate(plate)),
        cooking: this.plates.filter((plate) => plate.station === station.id && plate.status === "cooking").map((plate) => this.viewPlate(plate)),
      })),
      tables: this.openTables(),
      callouts: this.callouts.slice(-40),
    };
  }

  clearCourse(tableLabel: string, course: string): number {
    let cleared = 0;
    for (const plate of this.plates) {
      if (plate.tableLabel !== tableLabel || plate.course !== course) continue;
      if (plate.status === "void" || plate.status === "served") continue;
      if (plate.status === "cooking") this.busy[plate.station] = Math.max(0, (this.busy[plate.station] ?? 0) - 1);
      this.queues[plate.station] = (this.queues[plate.station] ?? []).filter((entry) => entry.id !== plate.id);
      plate.status = "served";
      plate.servedAt = this.now;
      cleared += 1;
    }
    return cleared;
  }

  ackAllergy(station: StationId, tableLabel?: string): number {
    let count = 0;
    for (const plate of this.plates) {
      if (!plate.allergy || plate.acked || plate.station !== station) continue;
      if (tableLabel && plate.tableLabel.toLowerCase() !== tableLabel.toLowerCase()) continue;
      if (plate.status === "void" || plate.status === "served") continue;
      plate.acked = true;
      if (!this.chefReleaseRequired) plate.chefVerified = true;
      count += 1;
    }
    return count;
  }

  verifyAllergy(tableLabel: string): number {
    let count = 0;
    for (const plate of this.plates) {
      if (!plate.allergy || plate.chefVerified) continue;
      if (plate.tableLabel.toLowerCase() !== tableLabel.toLowerCase()) continue;
      if (plate.status === "void" || plate.status === "served") continue;
      if (!plate.acked) continue;
      plate.chefVerified = true;
      count += 1;
    }
    return count;
  }

  holdTable(tableLabel: string): void {
    this.heldTables.add(tableLabel);
  }

  resumeTable(tableLabel: string): void {
    this.heldTables.delete(tableLabel);
  }

  releaseCourse(tableLabel: string, course: string): void {
    this.releasedCourses.add(`${tableLabel}:${course}`);
  }

  cancelTicket(tableId: string): number {
    let count = 0;
    for (const plate of this.plates) {
      if (plate.tableId !== tableId) continue;
      if (plate.status === "void" || plate.status === "served") continue;
      if (plate.status === "cooking") this.busy[plate.station] = Math.max(0, (this.busy[plate.station] ?? 0) - 1);
      this.queues[plate.station] = (this.queues[plate.station] ?? []).filter((entry) => entry.id !== plate.id);
      plate.status = "void";
      plate.voidReason = "cancelled";
      count += 1;
    }
    return count;
  }

  extend(station: StationId, seconds: number, tableLabel?: string): number {
    let count = 0;
    for (const plate of this.plates) {
      if (plate.station !== station) continue;
      if (tableLabel && plate.tableLabel.toLowerCase() !== tableLabel.toLowerCase()) continue;
      if (plate.status !== "queued" && plate.status !== "cooking") continue;
      plate.expectedCook += seconds;
      if (plate.status === "cooking") plate.cookSeconds += seconds;
      count += 1;
    }
    return count;
  }

  ahead(station: StationId, orderAt: number, id: string): number {
    return this.queues[station].filter((plate) => plate.orderAt < orderAt && plate.id !== id).length;
  }

  audit(): { ok: boolean; submitted: number; lost: number; duplicate: number; misrouted: number; stuck: number } {
    const seen = new Set<string>();
    let duplicate = 0;
    let misrouted = 0;
    for (const plate of this.plates) {
      if (seen.has(plate.id)) duplicate += 1;
      seen.add(plate.id);
      const spec = itemById(this.menu, plate.itemId);
      if (plate.status !== "void" && plate.station !== spec.station) misrouted += 1;
    }
    const lost = 0;
    const stuck = this.plates.filter((plate) => plate.status === "queued" || plate.status === "cooking" || plate.status === "pass").length;
    return { ok: duplicate === 0 && misrouted === 0 && lost === 0 && stuck === 0, submitted: this.plates.length, lost, duplicate, misrouted, stuck };
  }

  private tick(): void {
    this.applyAcks();
    this.complete();
    this.firedThisTick = [];
    this.pickupThisTick = [];
    this.fill();
    this.flushFires();
    this.flushPickups();
    this.risks();
  }

  private applyAcks(): void {
    if (this.voiceAck) return;
    for (const plate of this.plates) {
      if (plate.allergy && !plate.acked && this.now >= plate.orderAt + this.menu.service.allergyAckSeconds) {
        plate.acked = true;
        if (!this.chefReleaseRequired) plate.chefVerified = true;
      }
    }
  }

  private complete(): void {
    for (const plate of this.plates) {
      if (plate.status === "cooking" && plate.fireAt != null && this.now >= plate.fireAt + plate.cookSeconds + plate.expectedPlate) {
        plate.status = "pass";
        plate.readyAt = plate.fireAt + plate.cookSeconds + plate.expectedPlate;
        this.busy[plate.station] = Math.max(0, this.busy[plate.station] - 1);
        this.pickupThisTick.push(plate);
      }
      if (plate.status === "pass" && plate.readyAt != null && this.now >= plate.readyAt + this.menu.service.runnerSeconds) {
        plate.status = "served";
        plate.servedAt = plate.readyAt + this.menu.service.runnerSeconds;
      }
    }
  }

  private fill(): void {
    for (const station of this.menu.stations) {
      let guard = 0;
      while ((this.busy[station.id] ?? 0) < station.capacity && guard < 30) {
        const next = pickPlate(this.policy, this.queues[station.id], this);
        if (!next) break;
        this.queues[station.id] = this.queues[station.id].filter((plate) => plate.id !== next.id);
        this.start(next);
        guard += 1;
      }
    }
  }

  private start(plate: Plate): void {
    plate.status = "cooking";
    plate.fireAt = this.now;
    plate.cookSeconds = realizedCook(plate);
    this.busy[plate.station] += 1;
    this.firedThisTick.push(plate);
  }

  private flushFires(): void {
    const groups = new Map<string, Plate[]>();
    for (const plate of this.firedThisTick) {
      const list = groups.get(plate.tableId) ?? [];
      list.push(plate);
      groups.set(plate.tableId, list);
    }
    for (const plates of groups.values()) {
      const allergy = plates.find((plate) => plate.allergy)?.allergy;
      const head = allergy ? `ALLERGY ${allergy}. ` : "";
      this.say(this.now, "fire", `${head}${fireLine(plates, (id) => this.stationName(id))}`);
      const byStation = new Map<StationId, Plate[]>();
      for (const plate of plates) {
        const list = byStation.get(plate.station) ?? [];
        list.push(plate);
        byStation.set(plate.station, list);
      }
      for (const [station, group] of byStation) {
        this.emit({
          at: this.now,
          level: "fire",
          text: `Fire table ${group[0].tableLabel}: ${countNames(group)}.`,
          stations: [station],
          table: group[0].tableLabel,
          allergy: group.find((plate) => plate.allergy)?.allergy ?? null,
        });
      }
    }
  }

  private flushPickups(): void {
    const groups = new Map<string, Plate[]>();
    for (const plate of this.pickupThisTick) {
      const list = groups.get(plate.tableId) ?? [];
      list.push(plate);
      groups.set(plate.tableId, list);
    }
    for (const plates of groups.values()) {
      this.say(this.now, "pickup", `Pickup table ${plates[0].tableLabel}: ${plates.map((plate) => plateLabel(plate)).join(", ")}.`);
      const byStation = new Map<StationId, Plate[]>();
      for (const plate of plates) {
        const list = byStation.get(plate.station) ?? [];
        list.push(plate);
        byStation.set(plate.station, list);
      }
      for (const [station, group] of byStation) {
        this.emit({
          at: this.now,
          level: "pickup",
          text: `Pickup table ${group[0].tableLabel}: ${group.map((plate) => plateLabel(plate)).join(", ")}.`,
          stations: [station],
          table: group[0].tableLabel,
        });
      }
    }
  }

  private risks(): void {
    for (const plate of this.plates) {
      if (plate.warned || plate.status === "served" || plate.status === "void") continue;
      const elapsed = this.now - plate.orderAt;
      if (elapsed < 11 * 60) continue;
      const left = Math.max(0, Math.round((this.menu.service.goalSeconds - elapsed) / 60));
      plate.warned = true;
      const line = `Table ${plate.tableLabel} ${plate.spoken} at ${Math.round(elapsed / 60)} minutes, ${left} left.`;
      this.say(this.now, "risk", line);
      this.emit({ at: this.now, level: "risk", text: line, stations: [plate.station], table: plate.tableLabel, allergy: plate.allergy });
    }
  }

  private emit(event: PassEvent): void {
    this.events.push(event);
    this.onPass?.(event);
  }

  private allStations(): StationId[] {
    return this.menu.stations.map((station) => station.id);
  }

  private say(at: number, level: Callout["level"], text: string): void {
    this.callouts.push({ at, level, text });
    if (this.speaker.enabled) this.speaker.speak(text);
  }

  private working(): boolean {
    return this.plates.some((plate) => plate.status === "queued" || plate.status === "cooking" || plate.status === "pass");
  }

  private stationName(id: StationId): string {
    return this.menu.stations.find((station) => station.id === id)?.name ?? id;
  }

  private viewPlate(plate: Plate) {
    return {
      id: plate.id,
      table: plate.tableLabel,
      name: plateLabel(plate),
      elapsed: Math.max(0, this.now - plate.orderAt),
      allergy: plate.allergy,
      vip: plate.vip || plate.birthday,
      rush: plate.rush,
      refires: plate.refires,
      status: plate.status,
    };
  }

  private openTables() {
    const ids = [...new Set(this.plates.map((plate) => plate.tableId))];
    return ids
      .map((id) => {
        const plates = this.plates.filter((plate) => plate.tableId === id && plate.status !== "void");
        if (!plates.length || plates.every((plate) => plate.status === "served")) return null;
        return {
          id,
          label: plates[0].tableLabel,
          vip: plates.some((plate) => plate.vip || plate.birthday),
          allergy: plates.find((plate) => plate.allergy)?.allergy ?? null,
          plates: plates.map((plate) => this.viewPlate(plate)),
        };
      })
      .filter((table): table is NonNullable<typeof table> => table != null);
  }
}

export function pickPlate(policy: PolicyName, queue: Plate[], kitchen: Kitchen): Plate | null {
  const ready = queue.filter(
    (plate) =>
      plate.status === "queued" &&
      plate.orderAt <= kitchen.now &&
      !kitchen.heldTables.has(plate.tableLabel) &&
      (!plate.allergy || (plate.acked && plate.chefVerified)) &&
      !courseBlocked(plate, kitchen),
  );
  if (!ready.length) return null;
  if (policy === "fifo") {
    ready.sort((a, b) => a.orderAt - b.orderAt || a.id.localeCompare(b.id));
    return ready[0] ?? null;
  }
  const pool = ready.filter((plate) => !holdForWave(plate, kitchen));
  const urgent = ready.filter((plate) => slack(plate, kitchen) < 90);
  const list = pool.length ? pool : urgent;
  if (!list.length) return null;
  list.sort((a, b) => score(a, kitchen) - score(b, kitchen) || a.id.localeCompare(b.id));
  return list[0] ?? null;
}

function courseBlocked(plate: Plate, kitchen: Kitchen): boolean {
  if (plate.rush) return false;
  if (kitchen.releasedCourses.has(`${plate.tableLabel}:${plate.course}`)) return false;
  const earlier = plate.course === "main" ? "app" : plate.course === "dessert" ? "main" : null;
  if (!earlier) return false;
  const prior = kitchen.plates.filter((other) => other.tableLabel === plate.tableLabel && other.course === earlier && other.status !== "void");
  if (!prior.length) return false;
  return prior.some((other) => other.status !== "served");
}

function holdForWave(plate: Plate, kitchen: Kitchen): boolean {
  if (kitchen.draining || plate.course === "drink" || plate.rush) return false;
  const mates = kitchen.plates.filter(
    (other) =>
      other.tableId === plate.tableId &&
      other.wave === plate.wave &&
      other.id !== plate.id &&
      other.status !== "void" &&
      !courseBlocked(other, kitchen),
  );
  if (!mates.length) return false;
  const mine = plate.expectedCook + plate.expectedPlate;
  let latest = kitchen.now + mine;
  for (const mate of mates) {
    const duration = mate.expectedCook + mate.expectedPlate;
    if (mate.fireAt != null) latest = Math.max(latest, mate.fireAt + duration);
    else latest = Math.max(latest, kitchen.now + duration + queueDelay(mate, kitchen));
  }
  const ideal = latest - mine;
  if (kitchen.now + 15 < ideal && slack(plate, kitchen) > 300) return true;
  return false;
}

function queueDelay(plate: Plate, kitchen: Kitchen): number {
  const ahead = kitchen.ahead(plate.station, plate.orderAt, plate.id);
  const station = kitchen.menu.stations.find((entry) => entry.id === plate.station);
  const capacity = station?.capacity ?? 1;
  return Math.floor(ahead / capacity) * (plate.expectedCook + plate.expectedPlate);
}

function slack(plate: Plate, kitchen: Kitchen): number {
  return plate.orderAt + kitchen.menu.service.goalSeconds - kitchen.now - plate.expectedCook - plate.expectedPlate - kitchen.menu.service.runnerSeconds;
}

function score(plate: Plate, kitchen: Kitchen): number {
  let value = slack(plate, kitchen);
  if (plate.vip || plate.birthday || plate.rush) value -= 180;
  if (plate.allergy) value -= 40;
  if (plate.refires > 0) value -= 240;
  value -= plate.expectedCook / 20;
  return value;
}

export function realizedCook(plate: Plate): number {
  let hash = 2166136261;
  const key = `${plate.id}:${plate.refires}`;
  for (let index = 0; index < key.length; index += 1) hash = Math.imul(hash ^ key.charCodeAt(index), 16777619);
  const unit = (hash >>> 0) / 4294967296;
  return Math.max(30, Math.round(plate.expectedCook * (0.9 + unit * 0.25)));
}

function fireLine(plates: Plate[], stationName: (id: StationId) => string): string {
  const byStation = new Map<StationId, Plate[]>();
  for (const plate of plates) {
    const list = byStation.get(plate.station) ?? [];
    list.push(plate);
    byStation.set(plate.station, list);
  }
  const parts = [...byStation.entries()].map(([station, group], index) => {
    const names = countNames(group);
    return index === 0 ? `${names} on ${stationName(station).toLowerCase()}` : `ordering ${names}`;
  });
  return `Fire table ${plates[0].tableLabel}: ${parts.join("; ")}.`;
}

function countNames(plates: Plate[]): string {
  const counts = new Map<string, number>();
  for (const plate of plates) counts.set(plateLabel(plate), (counts.get(plateLabel(plate)) ?? 0) + 1);
  return [...counts.entries()].map(([name, count]) => `${countWord(count)} ${name}`).join(", ");
}

function plateSpoken(spec: { call?: string; name: string }): string {
  return spec.call ?? spec.name;
}

function plateLabel(plate: Plate): string {
  const mods = plate.mods.length ? ` ${plate.mods.join(" ")}` : "";
  return `${plate.spoken}${mods}`;
}

function countWord(count: number): string {
  return ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight"][count] ?? String(count);
}

export function clockLabel(secondsFromFive: number): string {
  const total = (17 * 60 + Math.floor(secondsFromFive / 60)) % (24 * 60);
  const hour24 = Math.floor(total / 60);
  const minute = total % 60;
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour = hour24 % 12 || 12;
  return `${hour}:${String(minute).padStart(2, "0")} ${suffix}`;
}
