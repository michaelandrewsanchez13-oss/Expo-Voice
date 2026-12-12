import type { Restaurant } from "../restaurant.js";
import type { TicketLine, TicketModifier } from "../types.js";

export type ServiceMode = "takeout" | "drive-thru";

export type Line = {
  itemId: string;
  quantity: number;
  size: string | null;
  modifiers: Record<string, number>;
};

export type Correction =
  | { kind: "set-qty-last"; quantity: number }
  | { kind: "set-qty"; index: number; quantity: number }
  | { kind: "add-mod"; index: number; modifier: string; count: number }
  | { kind: "remove"; index: number }
  | { kind: "set-size"; itemId: string; size: string };

export type ItemDef = {
  id: string;
  name: string;
  priceCents: number;
  category: "burger" | "side" | "drink" | "shake" | "kids" | "plate";
  phrases: string[];
  sizes: Record<string, number> | null;
  patties: number | null;
  cheese: number | null;
  side: boolean;
};

export type ModDef = {
  id: string;
  name: string;
  priceCents: number;
  phrases: string[];
  categories: string[];
};

export type Catalog = {
  items: ItemDef[];
  byId: Map<string, ItemDef>;
  modifiers: ModDef[];
  byMod: Map<string, ModDef>;
  itemPhrases: { phrase: string; itemId: string }[];
  upsellItemId: string;
  upsellPrompt: string;
  taxRate: number;
  dining: boolean;
};

export function cents(price: number): number {
  return Math.round(price * 100);
}

export function catalogFrom(restaurant: Restaurant): Catalog | null {
  if (!restaurant.ordering?.enabled) return null;
  const items: ItemDef[] = [];
  for (const item of restaurant.menu) {
    if (!item.order) continue;
    const sizes = item.order.sizes
      ? Object.fromEntries(Object.entries(item.order.sizes).map(([size, price]) => [size, cents(price)]))
      : null;
    items.push({
      id: item.id,
      name: item.name,
      priceCents: cents(item.price),
      category: item.order.category,
      phrases: item.order.phrases.map((phrase) => phrase.toLowerCase()),
      sizes,
      patties: item.order.patties ?? null,
      cheese: item.order.cheese ?? null,
      side: Boolean(item.order.side),
    });
  }
  const modifiers: ModDef[] = restaurant.ordering.modifiers.map((modifier) => ({
    id: modifier.id,
    name: modifier.name,
    priceCents: cents(modifier.price),
    phrases: modifier.phrases.map((phrase) => phrase.toLowerCase()).sort((a, b) => b.length - a.length),
    categories: modifier.categories,
  }));
  const byId = new Map(items.map((item) => [item.id, item]));
  if (!byId.has(restaurant.ordering.upsellItemId)) {
    throw new Error(`Upsell item ${restaurant.ordering.upsellItemId} is not on the order menu`);
  }
  const itemPhrases = items
    .flatMap((item) => item.phrases.map((phrase) => ({ phrase, itemId: item.id })))
    .sort((a, b) => b.phrase.length - a.phrase.length);
  return {
    items,
    byId,
    modifiers,
    byMod: new Map(modifiers.map((modifier) => [modifier.id, modifier])),
    itemPhrases,
    upsellItemId: restaurant.ordering.upsellItemId,
    upsellPrompt: restaurant.ordering.upsellPrompt,
    taxRate: restaurant.ordering.taxRate,
    dining: restaurant.ordering.mode === "dining",
  };
}

export function emptyMods(): Record<string, number> {
  return {};
}

export function burgerFromCounts(patties: number, cheese: number, others: Record<string, number>, catalog: Catalog): Line {
  let baseId = "hamburger";
  let basePatties = 1;
  let baseCheese = 0;
  if (cheese >= 1 && patties >= 2 && cheese >= 2 && catalog.byId.has("double-cheeseburger")) {
    baseId = "double-cheeseburger";
    basePatties = 2;
    baseCheese = 2;
  } else if (cheese >= 1 && catalog.byId.has("cheeseburger")) {
    baseId = "cheeseburger";
    basePatties = 1;
    baseCheese = 1;
  }
  const modifiers = { ...others };
  const extraPatties = patties - basePatties;
  const extraCheese = cheese - baseCheese;
  if (extraPatties > 0) modifiers["extra-patty"] = (modifiers["extra-patty"] ?? 0) + extraPatties;
  if (extraCheese > 0) modifiers["extra-cheese"] = (modifiers["extra-cheese"] ?? 0) + extraCheese;
  return filterLine({ itemId: baseId, quantity: 1, size: null, modifiers }, catalog);
}

export function canonicalize(line: Line, catalog: Catalog): Line {
  const item = catalog.byId.get(line.itemId);
  if (!item) return { ...line, modifiers: cleanMods(line.modifiers) };
  const allowed: Record<string, number> = {};
  for (const [id, count] of Object.entries(line.modifiers)) {
    const mod = catalog.byMod.get(id);
    if (!mod || count <= 0) continue;
    if (!mod.categories.includes(item.category)) continue;
    allowed[id] = count;
  }
  if (item.patties == null) {
    const size = item.sizes ? line.size ?? "medium" : null;
    return filterLine({ itemId: line.itemId, quantity: line.quantity, size, modifiers: allowed }, catalog);
  }
  let patties = item.patties + (allowed["extra-patty"] ?? 0);
  let cheese = (item.cheese ?? 0) + (allowed["extra-cheese"] ?? 0);
  if (allowed["no-cheese"]) cheese = 0;
  delete allowed["extra-patty"];
  delete allowed["extra-cheese"];
  delete allowed["no-cheese"];
  if (allowed["well-done"] && allowed.light) delete allowed.light;
  const built = burgerFromCounts(Math.max(1, patties), Math.max(0, cheese), allowed, catalog);
  built.quantity = line.quantity;
  built.size = null;
  return built;
}

export function hasSide(lines: Line[], catalog: Catalog): boolean {
  return lines.some((line) => catalog.byId.get(line.itemId)?.side);
}

export function modKey(modifiers: Record<string, number>): string {
  return Object.entries(modifiers)
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, count]) => `${id}:${count}`)
    .join("|");
}

export function lineKey(line: Line): string {
  return `${line.itemId}|${line.quantity}|${line.size ?? ""}|${modKey(line.modifiers)}`;
}

export function priceOrder(lines: Line[], catalog: Catalog, service: ServiceMode): {
  lines: TicketLine[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  service: ServiceMode;
} {
  const priced = lines.map((line) => priceLine(line, catalog));
  const subtotalCents = priced.reduce((sum, line) => sum + line.lineCents, 0);
  const taxCents = Math.round(subtotalCents * catalog.taxRate);
  return { lines: priced, subtotalCents, taxCents, totalCents: subtotalCents + taxCents, service };
}

export function ticketsEqual(
  actual: { service: ServiceMode; lines: TicketLine[]; totalCents: number },
  expected: { service: ServiceMode; lines: TicketLine[]; totalCents: number },
): string[] {
  const errors: string[] = [];
  if (actual.service !== expected.service) errors.push(`service ${actual.service} != ${expected.service}`);
  if (actual.totalCents !== expected.totalCents) errors.push(`total ${actual.totalCents} != ${expected.totalCents}`);
  if (actual.lines.length !== expected.lines.length) {
    errors.push(`line count ${actual.lines.length} != ${expected.lines.length}`);
  }
  const count = Math.max(actual.lines.length, expected.lines.length);
  for (let index = 0; index < count; index += 1) {
    const got = actual.lines[index];
    const want = expected.lines[index];
    if (!got || !want) {
      errors.push(`line ${index + 1} missing`);
      continue;
    }
    if (got.itemId !== want.itemId) errors.push(`line ${index + 1} item ${got.itemId} != ${want.itemId}`);
    if (got.quantity !== want.quantity) errors.push(`line ${index + 1} qty ${got.quantity} != ${want.quantity}`);
    if ((got.size ?? null) !== (want.size ?? null)) errors.push(`line ${index + 1} size ${got.size} != ${want.size}`);
    if (modKey(recordMods(got.modifiers)) !== modKey(recordMods(want.modifiers))) {
      errors.push(`line ${index + 1} modifiers ${modKey(recordMods(got.modifiers))} != ${modKey(recordMods(want.modifiers))}`);
    }
  }
  return errors;
}

export function readback(lines: Line[], catalog: Catalog, service: ServiceMode): string {
  const priced = priceOrder(lines, catalog, service);
  const spoken = priced.lines.map(speakTicketLine).join(", ");
  const where = catalog.dining ? "for the dining room" : service === "drive-thru" ? "drive-thru" : "takeout";
  return `That's ${spoken}. Total is ${speakMoney(priced.totalCents)}, ${where}. Should I place that?`;
}

export function upsellLine(catalog: Catalog): Line {
  return { itemId: catalog.upsellItemId, quantity: 1, size: null, modifiers: {} };
}

export function applyCorrection(lines: Line[], correction: Correction, catalog: Catalog): void {
  if (correction.kind === "set-qty-last") {
    const last = lines[lines.length - 1];
    if (last) last.quantity = correction.quantity;
    return;
  }
  if (correction.kind === "set-qty") {
    const line = lines[correction.index];
    if (line) line.quantity = correction.quantity;
    return;
  }
  if (correction.kind === "add-mod") {
    const line = lines[correction.index];
    if (!line) return;
    line.modifiers[correction.modifier] = (line.modifiers[correction.modifier] ?? 0) + correction.count;
    lines[correction.index] = canonicalize(line, catalog);
    return;
  }
  if (correction.kind === "remove") {
    if (correction.index >= 0 && correction.index < lines.length) lines.splice(correction.index, 1);
    return;
  }
  for (const line of lines) {
    const item = catalog.byId.get(line.itemId);
    if (line.itemId === correction.itemId && item?.sizes) line.size = correction.size;
  }
}

export function cloneLines(lines: Line[]): Line[] {
  return lines.map((line) => ({ ...line, modifiers: { ...line.modifiers } }));
}

function priceLine(line: Line, catalog: Catalog): TicketLine {
  const item = catalog.byId.get(line.itemId);
  if (!item) {
    return {
      itemId: line.itemId,
      name: line.itemId,
      quantity: line.quantity,
      size: line.size,
      modifiers: [],
      unitCents: 0,
      lineCents: 0,
    };
  }
  let unit = item.sizes && line.size && item.sizes[line.size] != null ? item.sizes[line.size] : item.priceCents;
  const modifiers: TicketModifier[] = Object.entries(line.modifiers)
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, count]) => {
      const mod = catalog.byMod.get(id);
      unit += (mod?.priceCents ?? 0) * count;
      return { id, name: mod?.name ?? id, count };
    });
  return {
    itemId: line.itemId,
    name: item.name,
    quantity: line.quantity,
    size: line.size,
    modifiers,
    unitCents: unit,
    lineCents: unit * line.quantity,
  };
}

function speakTicketLine(line: TicketLine): string {
  const qty = line.quantity === 1 ? "one" : String(line.quantity);
  const size = line.size ? `${line.size} ` : "";
  const mods = line.modifiers
    .map((modifier) => (modifier.count > 1 ? `${modifier.count} ${modifier.name}` : modifier.name))
    .join(", ");
  return `${qty} ${size}${line.name}${mods ? `, ${mods}` : ""}`;
}

export function speakMoney(totalCents: number): string {
  const dollars = Math.floor(totalCents / 100);
  const rem = totalCents % 100;
  if (rem === 0) return `${dollars} dollars`;
  return `${dollars} dollars and ${rem} cents`;
}

export function recordMods(modifiers: TicketModifier[]): Record<string, number> {
  return Object.fromEntries(modifiers.map((modifier) => [modifier.id, modifier.count]));
}

function filterLine(line: Line, catalog: Catalog): Line {
  const item = catalog.byId.get(line.itemId);
  const modifiers: Record<string, number> = {};
  for (const [id, count] of Object.entries(line.modifiers)) {
    const modifier = catalog.byMod.get(id);
    if (!item || !modifier || count <= 0) continue;
    if (!modifier.categories.includes(item.category)) continue;
    modifiers[id] = count;
  }
  if (modifiers["well-done"] && modifiers.light) delete modifiers.light;
  return { ...line, modifiers };
}

function cleanMods(modifiers: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(modifiers).filter(([, count]) => count > 0));
}
