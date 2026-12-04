import {
  applyCorrection,
  burgerFromCounts,
  canonicalize,
  type Catalog,
  type Correction,
  type Line,
  type ServiceMode,
} from "./model.js";

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

const ORDINALS: Record<string, number> = {
  first: 0,
  second: 1,
  third: 2,
  fourth: 3,
};

export function normalize(text: string): string {
  let value = text.toLowerCase().replace(/'/g, "");
  value = value.replace(/-/g, " ");
  value = value.replace(/[^a-z0-9\s]/g, " ");
  value = value.replace(/\b(\d+)\s*x\s*(\d+)\b/g, "$1 by $2");
  value = value.replace(/\bby (\d+)s\b/g, "by $1");
  const swaps: Array<[RegExp, string]> = [
    [/\bfrys\b|\bfry s\b/g, "fries"],
    [/\bweldon\b/g, "well done"],
    [/\blite\b/g, "light"],
    [/\bcheese burger\b/g, "cheeseburger"],
    [/\bcheeseberger\b/g, "cheeseburger"],
    [/\bham burger\b/g, "hamburger"],
    [/\bneopolitan\b|\bneo politan\b/g, "neapolitan"],
    [/\bvanella\b/g, "vanilla"],
    [/\bstraw berry\b/g, "strawberry"],
    [/\bchiles\b|\bchilies\b|\bchillie\b|\bchillies\b/g, "chilies"],
    [/\bmilk shake\b|\bmilkshake\b/g, "shake"],
    [/\bdrive through\b|\bdrivethrough\b|\bdrive thru\b/g, "drive thru"],
    [/\bto go\b/g, "takeout"],
    [/\bkids\b|\bkid\b/g, "kids"],
    [/\b(uh+|um+|erm)\b/g, " "],
  ];
  for (const [pattern, replacement] of swaps) value = value.replace(pattern, replacement);
  return value.replace(/\s+/g, " ").trim();
}

export function isDone(text: string): boolean {
  const value = normalize(text);
  return /\b(thats it|thats all|thats everything|that will be all|thatll be all|thatll be it|nothing else|im good|i am good)\b/.test(value);
}

export function utteranceHasItem(text: string, catalog: Catalog): boolean {
  return parseOrder(text, catalog).lines.length > 0;
}

export function parseOrder(text: string, catalog: Catalog): { lines: Line[]; service: ServiceMode | null } {
  const peeled = peelService(normalize(text));
  const lines = scanItems(peeled.rest, catalog);
  return { lines, service: peeled.service };
}

export function parseEdits(text: string, lines: Line[], catalog: Catalog): Correction[] {
  const value = normalize(text);
  const qty = value.match(/\bmake (?:that|it) (too|to|two|one|three|four|five|six|\d+)\b/);
  if (qty && lines.length) {
    return [{ kind: "set-qty-last", quantity: wordNumber(qty[1]) }];
  }
  const ordinal = value.match(/\bon the (first|second|third|fourth)(?: one)?\b/);
  if (ordinal) {
    const found = earliestModifier(value, catalog);
    const index = ORDINALS[ordinal[1]];
    if (found && lines[index]) return [{ kind: "add-mod", index, modifier: found.id, count: found.count }];
  }
  const sized = value.match(/\bmake the (.+?) (small|medium|large|sm|lg|med)\b/);
  if (sized) {
    const sample = parseOrder(sized[1], catalog).lines[0];
    const item = sample ? catalog.byId.get(sample.itemId) : undefined;
    if (sample && item?.sizes) return [{ kind: "set-size", itemId: sample.itemId, size: normalizeSize(sized[2]) }];
  }
  const counted = value.match(/\bmake the (.+?) (one|two|three|four|five|six|\d+)\b/);
  if (counted) {
    const index = findLine(lines, counted[1], catalog);
    if (index >= 0) return [{ kind: "set-qty", index, quantity: wordNumber(counted[2]) }];
  }
  const doneness = value.match(/\b(well done|light) (?:on )?(?:the )?(.+)$/);
  if (doneness) {
    const index = findLine(lines, doneness[2], catalog);
    const mod = doneness[1] === "light" ? "light" : "well-done";
    if (index >= 0 && allows(lines[index], mod, catalog)) return [{ kind: "add-mod", index, modifier: mod, count: 1 }];
  }
  const trailingDone = value.match(/\b(?:the )?(.+?) (well done|light)\b/);
  if (trailingDone) {
    const index = findLine(lines, trailingDone[1], catalog);
    const mod = trailingDone[2] === "light" ? "light" : "well-done";
    if (index >= 0 && allows(lines[index], mod, catalog)) return [{ kind: "add-mod", index, modifier: mod, count: 1 }];
  }
  const removed = value.match(/\b(?:scratch|cancel|remove|drop) the (.+)$/);
  if (removed) {
    const index = findLine(lines, removed[1], catalog);
    if (index >= 0) return [{ kind: "remove", index }];
  }
  return [];
}

export function applyUtterance(lines: Line[], text: string, catalog: Catalog): { lines: Line[]; service: ServiceMode | null; done: boolean } {
  const next = lines.map((line) => ({ ...line, modifiers: { ...line.modifiers } }));
  const edits = parseEdits(text, next, catalog);
  if (edits.length) {
    for (const edit of edits) applyCorrection(next, edit, catalog);
    return { lines: next.filter((line) => line.quantity > 0), service: null, done: isDone(text) };
  }
  const parsed = parseOrder(text, catalog);
  next.push(...parsed.lines);
  return { lines: next, service: parsed.service, done: isDone(text) };
}

function scanItems(text: string, catalog: Catalog): Line[] {
  const matches = collectMatches(text, catalog);
  const lines: Line[] = [];
  let previous = 0;
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index];
    const before = text.slice(previous, match.index);
    const lead = index === 0 ? before : splitGap(before).lead;
    const { quantity, size } = parseLead(lead);
    const next = matches[index + 1];
    const after = text.slice(match.end, next ? next.index : text.length);
    const mods = pullModifiers(next ? splitGap(after).mods : after, catalog);
    lines.push(buildLine(match, quantity, size, mods, catalog));
    previous = match.end;
  }
  return lines;
}

type Match = { index: number; end: number; itemId: string | null; patties: number; cheese: number };

function collectMatches(text: string, catalog: Catalog): Match[] {
  const found: Match[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const next = nextMatch(text, cursor, catalog);
    if (!next) break;
    found.push(next);
    cursor = next.end;
  }
  return found;
}

function nextMatch(text: string, from: number, catalog: Catalog): Match | null {
  let best: Match | null = null;
  for (const entry of catalog.itemPhrases) {
    const re = new RegExp(`\\b${escapeRegExp(entry.phrase)}\\b`, "g");
    re.lastIndex = from;
    const hit = re.exec(text);
    if (!hit || hit.index < from) continue;
    const candidate: Match = { index: hit.index, end: hit.index + entry.phrase.length, itemId: entry.itemId, patties: 0, cheese: 0 };
    best = prefer(best, candidate);
  }
  const nxn = new RegExp("\\b(\\d+|one|two|three|four|five|six)\\s+by\\s+(\\d+|one|two|three|four|five|six)\\b", "g");
  nxn.lastIndex = from;
  const hit = nxn.exec(text);
  if (hit && hit.index >= from) {
    best = prefer(best, {
      index: hit.index,
      end: hit.index + hit[0].length,
      itemId: null,
      patties: wordNumber(hit[1]),
      cheese: wordNumber(hit[2]),
    });
  }
  return best;
}

function prefer(current: Match | null, candidate: Match): Match {
  if (!current) return candidate;
  if (candidate.index < current.index) return candidate;
  if (candidate.index === current.index && candidate.end - candidate.index > current.end - current.index) return candidate;
  return current;
}

function buildLine(match: Match, quantity: number, size: string | null, modifiers: Record<string, number>, catalog: Catalog): Line {
  if (match.itemId == null) {
    const others = { ...modifiers };
    delete others["extra-patty"];
    delete others["extra-cheese"];
    delete others["no-cheese"];
    const line = burgerFromCounts(match.patties + (modifiers["extra-patty"] ?? 0), Math.max(0, match.cheese + (modifiers["extra-cheese"] ?? 0) - (modifiers["no-cheese"] ? match.cheese : 0)), others, catalog);
    line.quantity = quantity;
    return canonicalize(line, catalog);
  }
  return canonicalize({ itemId: match.itemId, quantity, size, modifiers }, catalog);
}

function splitGap(gap: string): { mods: string; lead: string } {
  const match = gap.match(/^(.*)(?:\b(?:and|also|plus)\b)([^]*)$/);
  if (!match) return { mods: "", lead: gap };
  return { mods: match[1], lead: match[2] };
}

function parseLead(gap: string): { quantity: number; size: string | null } {
  let value = gap.replace(/\b(can i get|let me get|let me do|ill take|ill do|i want|i need|id like|give me|gimme|yeah|yes|so|like|please|just|order of|an order of)\b/g, " ");
  value = value.replace(/\s+/g, " ").trim();
  let size: string | null = null;
  const sizeMatch = value.match(/\b(small|medium|large|med|lg|sm)\b\s*$/);
  if (sizeMatch && sizeMatch.index != null) {
    const token = sizeMatch[1];
    size = token === "sm" || token === "small" ? "small" : token === "lg" || token === "large" ? "large" : "medium";
    value = value.slice(0, sizeMatch.index).trim();
  }
  let quantity = 1;
  const qtyMatch = value.match(/\b(a couple of|a couple|a few|six|five|four|three|two|one|an|a|\d+)\b\s*$/);
  if (qtyMatch && qtyMatch.index != null) {
    quantity = wordNumber(qtyMatch[1]);
    value = value.slice(0, qtyMatch.index).trim();
  }
  return { quantity, size };
}

function pullModifiers(text: string, catalog: Catalog): Record<string, number> {
  let rest = text;
  const modifiers: Record<string, number> = {};
  for (let guard = 0; guard < 12; guard += 1) {
    const found = earliestModifier(rest, catalog);
    if (!found) break;
    modifiers[found.id] = (modifiers[found.id] ?? 0) + found.count;
    rest = `${rest.slice(0, found.index)} ${rest.slice(found.index + found.length)}`.replace(/\s+/g, " ");
  }
  if (modifiers["well-done"] && modifiers.light) delete modifiers.light;
  return modifiers;
}

function earliestModifier(text: string, catalog: Catalog): { id: string; count: number; index: number; length: number } | null {
  let best: { id: string; count: number; index: number; length: number } | null = null;
  const consider = (phrase: string, id: string, count: number) => {
    const hit = new RegExp(`\\b${escapeRegExp(phrase)}\\b`).exec(text);
    if (!hit) return;
    const candidate = { id, count, index: hit.index, length: hit[0].length };
    if (!best || candidate.index < best.index || (candidate.index === best.index && candidate.length > best.length)) best = candidate;
  };
  for (const modifier of catalog.modifiers) {
    for (const phrase of modifier.phrases) {
      const counted = phrase.match(/^(\d+|two|three|four|five|six) (.+)$/);
      consider(phrase, modifier.id, counted ? wordNumber(counted[1]) : 1);
      if (counted) continue;
      for (const prefix of ["two", "three", "four", "2", "3", "4"]) consider(`${prefix} ${phrase}`, modifier.id, wordNumber(prefix));
    }
  }
  return best;
}

function peelService(text: string): { service: ServiceMode | null; rest: string } {
  let service: ServiceMode | null = null;
  let rest = text;
  if (/\bdrive thru\b/.test(rest)) {
    service = "drive-thru";
    rest = rest.replace(/\b(?:for the |for )?drive thru\b/g, " ");
  }
  if (/\btakeout\b/.test(rest)) {
    service = service ?? "takeout";
    rest = rest.replace(/\b(?:for )?takeout\b/g, " ");
  }
  return { service, rest: rest.replace(/\s+/g, " ").trim() };
}

function findLine(lines: Line[], phrase: string, catalog: Catalog): number {
  const parsed = parseOrder(phrase, catalog).lines[0];
  const itemId = parsed?.itemId;
  if (!itemId) return -1;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index].itemId === itemId) return index;
  }
  return -1;
}

function allows(line: Line, modifierId: string, catalog: Catalog): boolean {
  const item = catalog.byId.get(line.itemId);
  const modifier = catalog.byMod.get(modifierId);
  if (!item || !modifier) return false;
  return modifier.categories.includes(item.category);
}

function normalizeSize(token: string): string {
  if (token === "sm" || token === "small") return "small";
  if (token === "lg" || token === "large") return "large";
  return "medium";
}

function wordNumber(token: string): number {
  if (/^\d+$/.test(token)) return Number(token);
  if (token === "a couple of" || token === "a couple" || token === "too" || token === "to") return 2;
  if (token === "a few") return 3;
  if (token === "a" || token === "an") return 1;
  return NUMBER_WORDS[token] ?? 1;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
