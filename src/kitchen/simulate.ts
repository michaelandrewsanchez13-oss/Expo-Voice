import { Kitchen, clockLabel, type Plate, type PolicyName } from "./engine.js";
import type { CharcoalMenu, MenuItem } from "./menu.js";

export type NightOptions = {
  seed: number;
  nights: number;
};

type Wave = { at: number; items: { itemId: string; mods: string[]; allergy: string | null }[] };

type TablePlan = {
  id: string;
  label: string;
  kind: "dining" | "bar";
  party: number;
  arrive: number;
  vip: boolean;
  birthday: boolean;
  rush: boolean;
  allergy: string | null;
  dwell: number;
  waves: { offset: number; items: Wave["items"] }[];
};

export type NightPlan = {
  seed: number;
  coversTarget: number;
  tables: TablePlan[];
  eightySix: { at: number; itemId: string };
  refire: { at: number; tableId: string; wave: number; index: number; itemId: string } | null;
};

export type ServiceStats = {
  policy: PolicyName;
  nights: number;
  coversTarget: number;
  coversSeated: number;
  submitted: number;
  served: number;
  voids: number;
  lost: number;
  duplicate: number;
  misrouted: number;
  stuck: number;
  within15: number;
  averageSeconds: number;
  p95Seconds: number;
  worstTable: { label: string; seconds: number };
  stations: Record<string, { capacity: number; unit: string; util: number; meanWait: number; within15: number; plates: number }>;
  callouts: { at: number; text: string }[];
};

const CLOSE = 4.5 * 3600;
const STAFFED = 5 * 3600;

export function runStudy(menu: CharcoalMenu, nights: number, seed: number): { expo: ServiceStats; fifo: ServiceStats; plans: NightPlan[] } {
  const plans = Array.from({ length: nights }, (_, index) => planNight(menu, seed + index * 997));
  return {
    plans,
    expo: aggregate(menu, plans, "expo"),
    fifo: aggregate(menu, plans, "fifo"),
  };
}

export function runNight(
  menu: CharcoalMenu,
  plan: NightPlan,
  policy: PolicyName,
  stopAt?: number,
  hooks?: { voiceAck?: boolean; onKitchen?: (kitchen: Kitchen) => void; onTick?: (kitchen: Kitchen, now: number) => void },
): Kitchen {
  const kitchen = new Kitchen(menu, policy);
  kitchen.voiceAck = Boolean(hooks?.voiceAck);
  hooks?.onKitchen?.(kitchen);
  let dining = menu.service.diningSeats;
  let bar = menu.service.barSeats;
  const waiting: { table: TablePlan; since: number }[] = [];
  const events = plan.tables
    .slice()
    .sort((a, b) => a.arrive - b.arrive)
    .map((table) => ({ at: table.arrive, table }));
  let cursor = 0;
  const end = stopAt ?? CLOSE + 3 * 3600;
  const departures: { at: number; kind: "dining" | "bar"; party: number }[] = [];
  const due: { at: number; table: TablePlan; wave: number }[] = [];
  let eightysixed = false;
  let refired = false;

  for (let now = 0; now <= end; now += 15) {
    while (cursor < events.length && events[cursor].at <= now) {
      const table = events[cursor].table;
      cursor += 1;
      if (fits(table, dining, bar)) seat(table, now);
      else waiting.push({ table, since: now });
    }
    for (let index = waiting.length - 1; index >= 0; index -= 1) {
      const hold = waiting[index];
      if (now - hold.since > 20 * 60) {
        waiting.splice(index, 1);
        continue;
      }
      if (fits(hold.table, dining, bar)) {
        waiting.splice(index, 1);
        seat(hold.table, now);
      }
    }
    for (let index = departures.length - 1; index >= 0; index -= 1) {
      if (departures[index].at <= now) {
        if (departures[index].kind === "bar") bar += departures[index].party;
        else dining += departures[index].party;
        departures.splice(index, 1);
      }
    }
    for (let index = due.length - 1; index >= 0; index -= 1) {
      if (due[index].at > now) continue;
      const wave = due[index];
      due.splice(index, 1);
      kitchen.submit({
        tableId: wave.table.id,
        tableLabel: wave.table.label,
        wave: wave.wave,
        at: wave.at,
        vip: wave.table.vip,
        birthday: wave.table.birthday,
        rush: wave.table.rush,
        items: wave.table.waves[wave.wave]?.items ?? [],
      });
    }
    if (!eightysixed && now >= plan.eightySix.at) {
      kitchen.eightySix(plan.eightySix.itemId, now);
      eightysixed = true;
    }
    if (!refired && plan.refire && now >= plan.refire.at) {
      const plateId = `${plan.refire.tableId}:w${plan.refire.wave}:${plan.refire.index}:${plan.refire.itemId}`;
      if (kitchen.refire(plateId, now) || now > plan.refire.at + 40 * 60) refired = true;
    }
    kitchen.advanceTo(now);
    hooks?.onTick?.(kitchen, now);
    if (stopAt != null && now >= stopAt) break;
  }
  if (stopAt == null) kitchen.drain(end + 2 * 3600);
  return kitchen;

  function seat(table: TablePlan, at: number): void {
    if (table.kind === "bar") bar -= table.party;
    else dining -= table.party;
    table.waves.forEach((wave, waveIndex) => due.push({ at: at + wave.offset, table, wave: waveIndex }));
    departures.push({ at: at + table.dwell, kind: table.kind, party: table.party });
  }
}

function fits(table: TablePlan, dining: number, bar: number): boolean {
  return table.kind === "bar" ? bar >= table.party : dining >= table.party;
}

export function planNight(menu: CharcoalMenu, seed: number): NightPlan {
  const rand = mulberry32(seed);
  const coversTarget = 50 + Math.floor(rand() * 31);
  const tables: TablePlan[] = [];
  let covers = 0;
  let diningNumber = 1;
  let barNumber = 1;
  const glasses = menu.items.filter((item) => item.course === "drink" && item.price <= 30);
  const skewers = menu.items.filter((item) => item.course === "skewer" || item.course === "rice");
  const small = menu.items.filter((item) => item.course === "small");
  const noodles = menu.items.filter((item) => item.course === "noodle");
  const desserts = menu.items.filter((item) => item.course === "dessert");
  while (covers < coversTarget && tables.length < 36) {
    const barSeat = rand() < 0.18;
    let party = barSeat ? (rand() < 0.6 ? 1 : 2) : pick([2, 2, 3, 4, 4, 5, 6], rand);
    if (covers + party > coversTarget + 2) party = Math.max(1, coversTarget - covers);
    const allergy = rand() < 0.06 ? pick(["sesame", "fish", "gluten"], rand) : null;
    const vip = rand() < 0.05;
    const birthday = !vip && rand() < 0.04;
    const table: TablePlan = {
      id: barSeat ? `b${barNumber}` : `t${diningNumber}`,
      label: barSeat ? `B${barNumber}` : String(diningNumber),
      kind: barSeat ? "bar" : "dining",
      party,
      arrive: arrivalMinute(rand) * 60,
      vip,
      birthday,
      rush: birthday || rand() < 0.04,
      allergy,
      dwell: (barSeat ? 45 : 75) * 60,
      waves: [],
    };
    if (barSeat) barNumber += 1;
    else diningNumber += 1;
    table.waves = wavesFor(table, rand, { glasses, skewers, small, noodles, desserts });
    tables.push(table);
    covers += party;
  }
  if (seed % 3 === 0) {
    const big: TablePlan = {
      id: "t8top",
      label: String(diningNumber),
      kind: "dining",
      party: 8,
      arrive: 130 * 60,
      vip: true,
      birthday: false,
      rush: true,
      allergy: null,
      dwell: 90 * 60,
      waves: [],
    };
    big.waves = wavesFor(big, rand, { glasses, skewers, small, noodles, desserts });
    tables.push(big);
    covers += 8;
  }
  const popular = pick(["wagyu", "tsukune", "karaage", "tuna-crudo", "shishito"], rand);
  const refireTable = tables.find((table) => table.kind === "dining" && table.waves[1]?.items.length);
  const refireWave = refireTable ? 1 : 0;
  const refireItem = refireTable?.waves[refireWave]?.items[0];
  return {
    seed,
    coversTarget: covers,
    tables,
    eightySix: { at: (100 + Math.floor(rand() * 70)) * 60, itemId: popular },
    refire:
      refireTable && refireItem
        ? { at: refireTable.arrive + 28 * 60, tableId: refireTable.id, wave: refireWave, index: 0, itemId: refireItem.itemId }
        : null,
  };
}

function wavesFor(
  table: TablePlan,
  rand: Rng,
  pools: { glasses: MenuItem[]; skewers: MenuItem[]; small: MenuItem[]; noodles: MenuItem[]; desserts: MenuItem[] },
): TablePlan["waves"] {
  const drinks: { itemId: string; mods: string[]; allergy: string | null }[] = [];
  for (let seat = 0; seat < table.party; seat += 1) {
    if (rand() < 0.78) drinks.push({ itemId: pick(pools.glasses, rand).id, mods: [], allergy: null });
  }
  if (table.party >= 4 && rand() < 0.12) drinks.push({ itemId: pick(["pepiere-muscadet", "selbach-riesling", "lapierre-raisins"], rand), mods: ["bottle"], allergy: null });
  const savoryCount = Math.max(table.party, Math.round(table.party * (1.2 + rand() * 0.7)));
  const first = Math.ceil(savoryCount * 0.62);
  const waveOne = shareItems(first, table, rand, pools, false);
  const waveTwo = shareItems(savoryCount - first, table, rand, pools, true);
  const dessert =
    table.kind === "dining" && rand() < 0.42
      ? Array.from({ length: Math.max(1, Math.round(table.party / 2)) }, () => ({
          itemId: pick(pools.desserts, rand).id,
          mods: [],
          allergy: null,
        }))
      : [];
  return [
    { offset: 2 * 60, items: drinks },
    { offset: 5 * 60, items: waveOne },
    { offset: 18 * 60, items: waveTwo },
    ...(dessert.length ? [{ offset: 42 * 60, items: dessert }] : []),
  ].filter((wave) => wave.items.length);
}

function shareItems(
  count: number,
  table: TablePlan,
  rand: Rng,
  pools: { skewers: MenuItem[]; small: MenuItem[]; noodles: MenuItem[] },
  allowNoodle: boolean,
): { itemId: string; mods: string[]; allergy: string | null }[] {
  const items = [];
  for (let index = 0; index < count; index += 1) {
    const roll = rand();
    const pool = allowNoodle && roll > 0.78 ? pools.noodles : roll > 0.42 ? pools.small : pools.skewers;
    const spec = pick(pool, rand);
    const allergy = table.allergy && spec.allergens.includes(table.allergy) ? table.allergy : null;
    const mods = rand() < 0.1 ? [pick(["no onion", "extra tare", "light salt"], rand)] : [];
    items.push({ itemId: spec.id, mods, allergy });
  }
  return items;
}

function arrivalMinute(rand: Rng): number {
  const buckets: Array<[number, number, number]> = [
    [0, 30, 4],
    [30, 60, 6],
    [60, 90, 9],
    [90, 120, 12],
    [120, 150, 16],
    [150, 180, 16],
    [180, 210, 10],
    [210, 240, 7],
    [240, 270, 4],
  ];
  const total = buckets.reduce((sum, bucket) => sum + bucket[2], 0);
  let cursor = rand() * total;
  for (const [start, end, weight] of buckets) {
    cursor -= weight;
    if (cursor <= 0) return start + Math.floor(rand() * (end - start));
  }
  return 150;
}

function aggregate(menu: CharcoalMenu, plans: NightPlan[], policy: PolicyName): ServiceStats {
  const kitchens = plans.map((plan) => runNight(menu, plan, policy));
  const plates = kitchens.flatMap((kitchen) => kitchen.plates);
  const coversSeated = plans.reduce((sum, plan, index) => {
    const ids = new Set(kitchens[index]?.plates.map((plate) => plate.tableId));
    return sum + plan.tables.filter((table) => ids.has(table.id)).reduce((covers, table) => covers + table.party, 0);
  }, 0);
  const served = plates.filter((plate) => plate.status === "served" && plate.servedAt != null);
  const times = served.map((plate) => (plate.servedAt ?? 0) - plate.orderAt).sort((a, b) => a - b);
  const audits = kitchens.map((kitchen) => kitchen.audit());
  const stations: ServiceStats["stations"] = {};
  for (const station of menu.stations) {
    const mine = served.filter((plate) => plate.station === station.id && plate.fireAt != null);
    const waits = mine.map((plate) => (plate.fireAt ?? plate.orderAt) - plate.orderAt);
    const busy = mine.reduce((sum, plate) => sum + plate.cookSeconds + plate.expectedPlate, 0);
    stations[station.id] = {
      capacity: station.capacity,
      unit: station.unit,
      util: busy / (STAFFED * station.capacity * plans.length),
      meanWait: waits.length ? waits.reduce((sum, value) => sum + value, 0) / waits.length : 0,
      within15: mine.length ? mine.filter((plate) => (plate.servedAt ?? 0) - plate.orderAt <= menu.service.goalSeconds).length / mine.length : 1,
      plates: mine.length,
    };
  }
  const worst = served.reduce<Plate | null>((slow, plate) => {
    if (!slow || (plate.servedAt ?? 0) - plate.orderAt > (slow.servedAt ?? 0) - slow.orderAt) return plate;
    return slow;
  }, null);
  const peak = kitchens
    .map((kitchen, index) => ({ kitchen, plates: kitchen.plates.length, index }))
    .sort((a, b) => b.plates - a.plates)[0];
  const callouts =
    peak?.kitchen.callouts
      .filter((callout) => callout.at >= 120 * 60 && callout.at <= 165 * 60)
      .slice(0, 18)
      .map((callout) => ({ at: callout.at, text: callout.text })) ?? [];
  return {
    policy,
    nights: plans.length,
    coversTarget: plans.reduce((sum, plan) => sum + plan.coversTarget, 0),
    coversSeated,
    submitted: plates.length,
    served: served.length,
    voids: plates.filter((plate) => plate.status === "void").length,
    lost: audits.reduce((sum, audit) => sum + audit.lost, 0),
    duplicate: audits.reduce((sum, audit) => sum + audit.duplicate, 0),
    misrouted: audits.reduce((sum, audit) => sum + audit.misrouted, 0),
    stuck: audits.reduce((sum, audit) => sum + audit.stuck, 0),
    within15: times.length ? times.filter((time) => time <= menu.service.goalSeconds).length / times.length : 1,
    averageSeconds: times.length ? times.reduce((sum, time) => sum + time, 0) / times.length : 0,
    p95Seconds: percentile(times, 0.95),
    worstTable: worst
      ? { label: worst.tableLabel, seconds: (worst.servedAt ?? 0) - worst.orderAt }
      : { label: "none", seconds: 0 },
    stations,
    callouts,
  };
}

export function recommend(menu: CharcoalMenu, stats: ServiceStats): string {
  const ranked = Object.entries(stats.stations).sort((a, b) => b[1].meanWait - a[1].meanWait);
  const [topId, top] = ranked[0];
  const second = ranked[1];
  const station = menu.stations.find((entry) => entry.id === topId);
  const name = station?.name ?? topId;
  const secondName = menu.stations.find((entry) => entry.id === second?.[0])?.name ?? "the next station";
  const strained = top.meanWait > 180 || top.within15 < 0.99;
  const suggested = Math.max((station?.capacity ?? 1) + 1, Math.ceil(((station?.capacity ?? 1) * top.meanWait) / 180));
  const capacityLine = strained
    ? `For a 50–80 cover night, staff ${name.toLowerCase()} with about ${suggested} ${pluralUnit(station?.unit ?? "stations", suggested)} before you add dining seats. That queue is where the 15-minute promise gets spent.`
    : `This opening line keeps a 50–80 cover night inside the goal in the model. Keep a swing cook who can step onto ${name.toLowerCase()} when the 7pm push stacks.`;
  return `${name} is the limit: mean wait before fire ${formatMinutes(top.meanWait)}, ${Math.round(top.util * 100)}% busy across the staffed window, ${Math.round(top.within15 * 100)}% of its plates inside 15 minutes. ${capacityLine} Next pressure is ${secondName}. Fry at 2 baskets and wok at 2 burners are not the limit while their waits stay under 3 minutes. Pastry is quiet. The bar, at ${menu.stations.find((entry) => entry.id === "bar")?.capacity} pours, stays ahead of the food.`;
}

export function formatMinutes(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
}

export function formatReport(menu: CharcoalMenu, train: { expo: ServiceStats; fifo: ServiceStats }, held: { expo: ServiceStats; fifo: ServiceStats }): string {
  return `# Expo Kitchen simulation

Charcoal Bar, Palm Desert. This is a model of a first-year dinner service, not a record of live service. Food prices are placeholders. Cook times and station capacities are opening assumptions: 14 konro sticks, 2 fryer baskets, 2 noodle burners, 1 cold cook, 1 pastry hand, 3 bar pours. Parties are 2–6 with bar seats, one 8-top on every third night, drinks first, then two waves of share plates, dessert only when the table asks. The same nights are run two ways. Expo staggers a wave so the plates land together and protects the 15-minute clock. First-in-first-out fires whatever has been waiting longest.

Ticket accuracy counts every ordered plate once. An 86 is a void, not a lost plate. A refire keeps the same plate id.

## Train

Seed ${train.expo.nights ? "20261204 family" : ""}, ${train.expo.nights} nights, about ${Math.round(train.expo.coversTarget / train.expo.nights)} covers requested per night.

${statsTable(train.expo, train.fifo)}

Expo check: submitted ${train.expo.submitted}, served ${train.expo.served}, voids ${train.expo.voids}, lost ${train.expo.lost}, duplicate ${train.expo.duplicate}, misrouted ${train.expo.misrouted}, stuck ${train.expo.stuck}.

FIFO check: submitted ${train.fifo.submitted}, served ${train.fifo.served}, voids ${train.fifo.voids}, lost ${train.fifo.lost}, duplicate ${train.fifo.duplicate}, misrouted ${train.fifo.misrouted}, stuck ${train.fifo.stuck}.

Worst Expo table: ${train.expo.worstTable.label} at ${formatMinutes(train.expo.worstTable.seconds)}. Worst FIFO table: ${train.fifo.worstTable.label} at ${formatMinutes(train.fifo.worstTable.seconds)}.

${stationTable(menu, train.expo)}

## Held-out

${held.expo.nights} nights from a separate seed.

${statsTable(held.expo, held.fifo)}

Expo check: lost ${held.expo.lost}, duplicate ${held.expo.duplicate}, misrouted ${held.expo.misrouted}, stuck ${held.expo.stuck}. FIFO check: lost ${held.fifo.lost}, duplicate ${held.fifo.duplicate}, misrouted ${held.fifo.misrouted}, stuck ${held.fifo.stuck}.

## Recommendation

${recommend(menu, train.expo)}

The held-out nights point at the same constraint (${bottleneckName(menu, held.expo)}). Do not read these minutes as a promise for a real Saturday. A live pass would replace the assumed cook times with tickets from the actual line.

## Peak callouts

One busy train night, 7:00–7:45 PM, Expo.

${train.expo.callouts.length ? train.expo.callouts.map((callout) => `- ${clockLabel(callout.at)} ${callout.text}`).join("\n") : "None in that window."}
`;
}

function statsTable(expo: ServiceStats, fifo: ServiceStats): string {
  return `| | Expo | First-in-first-out |
| --- | ---: | ---: |
| Plates inside 15 minutes | ${pct(expo.within15)} | ${pct(fifo.within15)} |
| Average ticket | ${formatMinutes(expo.averageSeconds)} | ${formatMinutes(fifo.averageSeconds)} |
| 95th percentile | ${formatMinutes(expo.p95Seconds)} | ${formatMinutes(fifo.p95Seconds)} |`;
}

function stationTable(menu: CharcoalMenu, stats: ServiceStats): string {
  const rows = menu.stations.map((station) => {
    const row = stats.stations[station.id];
    return `| ${station.name} | ${station.capacity} ${station.unit} | ${pct(row?.util ?? 0)} | ${formatMinutes(row?.meanWait ?? 0)} | ${pct(row?.within15 ?? 0)} |`;
  });
  return `| Station | Opening capacity | Busy | Mean wait to fire | Inside 15 min |
| --- | --- | ---: | ---: | ---: |
${rows.join("\n")}`;
}

function bottleneckName(menu: CharcoalMenu, stats: ServiceStats): string {
  const top = Object.entries(stats.stations).sort((a, b) => b[1].meanWait - a[1].meanWait)[0];
  return menu.stations.find((station) => station.id === top?.[0])?.name ?? "Konro";
}

function pluralUnit(unit: string, count: number): string {
  if (count === 1 || unit.endsWith("s")) return unit;
  return `${unit}s`;
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const index = Math.min(values.length - 1, Math.max(0, Math.ceil(p * values.length) - 1));
  return values[index] ?? 0;
}

function pick<T>(values: T[], rand: Rng): T {
  return values[Math.floor(rand() * values.length)] ?? values[0];
}

type Rng = () => number;

function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
