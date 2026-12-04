import { loadRestaurant, type Restaurant } from "../restaurant.js";
import type { TicketLine } from "../types.js";
import {
  applyCorrection,
  burgerFromCounts,
  canonicalize,
  catalogFrom,
  cloneLines,
  hasSide,
  priceOrder,
  upsellLine,
  type Catalog,
  type Correction,
  type Line,
  type ServiceMode,
} from "../ordering/model.js";

export type GeneratedOrder = {
  id: number;
  service: ServiceMode;
  utterance: string;
  corrections: string[];
  upsellAccepted: boolean;
  expected: {
    service: ServiceMode;
    lines: TicketLine[];
    totalCents: number;
  };
};

const TRAIN_SEED = 20261204;
const HELD_OUT_SEED = 20270125;

export function trainSeed(): number {
  return TRAIN_SEED;
}

export function heldOutSeed(): number {
  return HELD_OUT_SEED;
}

export function generateOrders(restaurant: Restaurant, seed: number, count: number): GeneratedOrder[] {
  const catalog = catalogFrom(restaurant);
  if (!catalog) throw new Error("Ordering is not enabled");
  const rand = mulberry32(seed);
  const orders: GeneratedOrder[] = [];
  let guard = 0;
  while (orders.length < count && guard < count * 20) {
    guard += 1;
    const made = makeOrder(catalog, rand, orders.length);
    if (made) orders.push(made);
  }
  if (orders.length < count) throw new Error(`Only generated ${orders.length} of ${count} orders`);
  return orders;
}

function makeOrder(catalog: Catalog, rand: Rng, id: number): GeneratedOrder | null {
  const service: ServiceMode = rand() < 0.5 ? "takeout" : "drive-thru";
  const lineCount = weighted(rand, [1, 2, 3, 4], [0.2, 0.4, 0.3, 0.1]);
  const initial: Line[] = [];
  for (let index = 0; index < lineCount; index += 1) initial.push(randomLine(catalog, rand));
  const spokenCorrections: string[] = [];
  const working = cloneLines(initial);
  const correctionCount = rand() < 0.35 ? 1 : rand() < 0.08 ? 2 : 0;
  for (let index = 0; index < correctionCount; index += 1) {
    const correction = randomCorrection(working, catalog, rand);
    if (!correction) break;
    spokenCorrections.push(renderCorrection(correction, working, catalog, rand));
    applyCorrection(working, correction, catalog);
    if (!working.length) return null;
  }
  const upsellAccepted = !hasSide(working, catalog) && rand() < 0.5;
  const finalLines = cloneLines(working);
  if (upsellAccepted) finalLines.push(upsellLine(catalog));
  const priced = priceOrder(finalLines, catalog, service);
  return {
    id,
    service,
    utterance: renderOrder(initial, service, catalog, rand),
    corrections: spokenCorrections,
    upsellAccepted,
    expected: { service, lines: priced.lines, totalCents: priced.totalCents },
  };
}

function randomLine(catalog: Catalog, rand: Rng): Line {
  const item = pick(catalog.items, rand);
  const quantity = randomQty(rand);
  if (item.category === "burger" && rand() < 0.28) {
    const patties = 1 + Math.floor(rand() * 4);
    const cheese = rand() < 0.75 ? patties : Math.max(0, patties - (rand() < 0.5 ? 1 : 0));
    const others = randomMods(item, catalog, rand, true);
    const line = burgerFromCounts(patties, cheese, others, catalog);
    line.quantity = quantity;
    return line;
  }
  const modifiers = randomMods(item, catalog, rand, false);
  const size = item.sizes ? pick(["small", "medium", "large"], rand) : null;
  return canonicalize({ itemId: item.id, quantity, size, modifiers }, catalog);
}

function randomMods(item: Catalog["items"][number], catalog: Catalog, rand: Rng, countsAlreadyApplied: boolean): Record<string, number> {
  const modifiers: Record<string, number> = {};
  const choices = catalog.modifiers.filter((modifier) => {
    if (!modifier.categories.includes(item.category)) return false;
    if (item.side && !["well-done", "light", "chopped-chilies"].includes(modifier.id)) return false;
    if (countsAlreadyApplied && ["extra-patty", "extra-cheese", "no-cheese"].includes(modifier.id)) return false;
    return true;
  });
  const groups = [
    ["no-onions", "raw-onions", "grilled-onions"],
    ["well-done", "light"],
    ["extra-cheese", "no-cheese"],
  ];
  const blocked = new Set<string>();
  for (const modifier of shuffle(choices, rand)) {
    if (rand() > 0.22) continue;
    if (blocked.has(modifier.id)) continue;
    if (Object.keys(modifiers).length >= 2) break;
    modifiers[modifier.id] = modifier.id === "extra-patty" && rand() < 0.2 ? 2 : 1;
    for (const group of groups) {
      if (group.includes(modifier.id)) group.forEach((id) => blocked.add(id));
    }
  }
  return modifiers;
}

function randomQty(rand: Rng): number {
  const roll = rand();
  if (roll < 0.62) return 1;
  if (roll < 0.86) return 2;
  if (roll < 0.96) return 3;
  return 4;
}

function randomCorrection(lines: Line[], catalog: Catalog, rand: Rng): Correction | null {
  const roll = rand();
  const last = lines[lines.length - 1];
  if (!last) return null;
  if (roll < 0.4) {
    let quantity = randomQty(rand);
    if (quantity === last.quantity) quantity = quantity === 4 ? 1 : quantity + 1;
    return { kind: "set-qty-last", quantity };
  }
  if (roll < 0.7) {
    const index = Math.floor(rand() * lines.length);
    const item = catalog.byId.get(lines[index].itemId);
    if (!item) return null;
    const options = catalog.modifiers.filter((modifier) => modifier.categories.includes(item.category) && !lines[index].modifiers[modifier.id]);
    const choice = options.filter((modifier) => !(item.side && !["well-done", "light", "chopped-chilies"].includes(modifier.id)));
    if (!choice.length) return null;
    const modifier = pick(choice, rand);
    return { kind: "add-mod", index, modifier: modifier.id, count: 1 };
  }
  if (roll < 0.85 && lines.length > 1) {
    const unique = lines.filter((line, index) => lines.findIndex((other) => other.itemId === line.itemId) === index && lines.filter((other) => other.itemId === line.itemId).length === 1);
    if (!unique.length) return null;
    const target = pick(unique, rand);
    return { kind: "remove", index: lines.indexOf(target) };
  }
  const drinks = lines.filter((line) => catalog.byId.get(line.itemId)?.sizes);
  if (drinks.length) {
    const drink = pick(drinks, rand);
    const sizes = ["small", "medium", "large"].filter((option) => drinks.some((line) => line.itemId === drink.itemId && line.size !== option));
    if (sizes.length) return { kind: "set-size", itemId: drink.itemId, size: pick(sizes, rand) };
  }
  return { kind: "set-qty-last", quantity: last.quantity === 1 ? 2 : 1 };
}

export function renderOrder(lines: Line[], service: ServiceMode, catalog: Catalog, rand: Rng): string {
  const openers = ["can I get", "let me do", "I'll take", "give me", "uh can I get", "yeah let me get", "so I want", "um I'll do"];
  const joiners = [" and ", ", and ", " plus ", " also "];
  const body = lines.map((line) => renderLine(line, catalog, rand)).join(pick(joiners, rand));
  const tail = service === "drive-thru" ? pick([" for the drive thru", " drive thru", " for drive thru"], rand) : pick([" for takeout", " to go", " for takeout"], rand);
  return `${pick(openers, rand)} ${body}${tail}`.replace(/\s+/g, " ").trim();
}

function renderLine(line: Line, catalog: Catalog, rand: Rng): string {
  const item = catalog.byId.get(line.itemId);
  if (!item) return line.itemId;
  const counts = burgerCounts(line, catalog);
  const onlyCountMods = Object.keys(line.modifiers).every((id) => id === "extra-patty" || id === "extra-cheese");
  let name = pick(item.phrases, rand);
  if (counts && counts.cheese > 0 && onlyCountMods && rand() < 0.4) {
    name = `${numberWord(counts.patties)} by ${numberWord(counts.cheese)}`;
  }
  const qty = renderQty(line.quantity, rand);
  const size = line.size ? `${pick(sizeWords(line.size), rand)} ` : "";
  const mods = renderMods(line, catalog, rand, name.includes(" by "));
  return `${qty}${size}${name}${mods}`.replace(/\s+/g, " ").trim();
}

function renderMods(line: Line, catalog: Catalog, rand: Rng, renderedAsCount: boolean): string {
  const phrases: string[] = [];
  for (const [id, count] of Object.entries(line.modifiers)) {
    if (renderedAsCount && (id === "extra-patty" || id === "extra-cheese")) continue;
    const modifier = catalog.byMod.get(id);
    if (!modifier) continue;
    const base = modifier.phrases.find((phrase) => !/^(\d+|two|three|four)\b/.test(phrase)) ?? modifier.phrases[0];
    phrases.push(count > 1 ? `${numberWord(count)} ${base}` : pick(modifier.phrases.filter((phrase) => !/^(\d+|two|three|four)\b/.test(phrase)), rand));
  }
  if (!phrases.length) return "";
  return ` ${phrases.join(pick([" and ", ", "], rand))}`;
}

function renderQty(quantity: number, rand: Rng): string {
  if (quantity === 1) return pick(["a ", "one ", ""], rand);
  if (quantity === 2) return pick(["two ", "2 ", "a couple "], rand);
  if (quantity === 3) return pick(["three ", "3 ", "a few "], rand);
  return pick([`${quantity} `, `${numberWord(quantity)} `], rand);
}

function sizeWords(size: string): string[] {
  if (size === "small") return ["small", "sm"];
  if (size === "large") return ["large", "lg"];
  return ["medium", "med"];
}

export function renderCorrection(correction: Correction, lines: Line[], catalog: Catalog, rand: Rng): string {
  if (correction.kind === "set-qty-last") {
    if (correction.quantity === 2) return pick(["actually make that two", "wait make that two", "make that too", "make that to"], rand);
    return pick([`actually make that ${numberWord(correction.quantity)}`, `make that ${correction.quantity}`], rand);
  }
  if (correction.kind === "add-mod") {
    const modifier = catalog.byMod.get(correction.modifier);
    const phrase = modifier ? pick(modifier.phrases.filter((item) => !/^\d|^(two|three|four) /.test(item)), rand) : correction.modifier;
    const ordinal = ["first", "second", "third", "fourth"][correction.index] ?? "first";
    return pick([`${phrase} on the ${ordinal} one`, `and ${phrase} on the ${ordinal} one`], rand);
  }
  if (correction.kind === "remove") {
    const name = catalog.byId.get(lines[correction.index]?.itemId ?? "")?.phrases[0] ?? "item";
    return pick([`scratch the ${name}`, `cancel the ${name}`, `remove the ${name}`], rand);
  }
  if (correction.kind === "set-qty") {
    const name = catalog.byId.get(lines[correction.index]?.itemId ?? "")?.phrases[0] ?? "item";
    return `make the ${name} ${numberWord(correction.quantity)}`;
  }
  const name = catalog.byId.get(correction.itemId)?.phrases[0] ?? "item";
  return `make the ${name} ${correction.size}`;
}

function burgerCounts(line: Line, catalog: Catalog): { patties: number; cheese: number } | null {
  const item = catalog.byId.get(line.itemId);
  if (!item || item.patties == null) return null;
  return {
    patties: item.patties + (line.modifiers["extra-patty"] ?? 0),
    cheese: (item.cheese ?? 0) + (line.modifiers["extra-cheese"] ?? 0),
  };
}

function numberWord(value: number): string {
  return ["zero", "one", "two", "three", "four", "five", "six"][value] ?? String(value);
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

function pick<T>(values: T[], rand: Rng): T {
  return values[Math.floor(rand() * values.length)] ?? values[0];
}

function weighted(rand: Rng, values: number[], weights: number[]): number {
  const roll = rand();
  let cursor = 0;
  for (let index = 0; index < values.length; index += 1) {
    cursor += weights[index];
    if (roll < cursor) return values[index];
  }
  return values[values.length - 1];
}

function shuffle<T>(values: T[], rand: Rng): T[] {
  const copy = values.slice();
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rand() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

export function burgerRestaurant(): Restaurant {
  return loadRestaurant("restaurants/burger-stand.yaml");
}
