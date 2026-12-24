import type { Restaurant } from "../restaurant.js";

/**
 * Deepgram hints for <ConversationRelay>. Twilio documents hints as a comma-separated list and
 * publishes no hard limit, so keep the list short and well under a safe cap.
 */
export const HINTS_MAX_CHARS = 900;
export const HINTS_MAX_ITEMS = 60;

const EXTRA_TERMS = ["yakitori", "tsukune", "negima", "karaage", "ramen", "edamame", "sesame", "takeout", "reservation", "allergy"];

export function buildHints(restaurant: Restaurant): string[] {
  const candidates: string[] = [restaurant.name, restaurant.city, restaurant.hostName, "El Paseo", "español", "Spanish"];
  for (const item of restaurant.menu) candidates.push(item.name);
  candidates.push(...EXTRA_TERMS);
  for (const item of restaurant.menu) {
    const phrases = (item as { order?: { phrases?: string[] } }).order?.phrases ?? (item as { aliases?: string[] }).aliases ?? [];
    for (const phrase of phrases) candidates.push(phrase);
    for (const allergen of item.allergens ?? []) candidates.push(allergen);
  }

  const seen = new Set<string>();
  const hints: string[] = [];
  let length = 0;
  for (const raw of candidates) {
    const hint = String(raw ?? "").replace(/,/g, " ").replace(/\s+/g, " ").trim();
    if (!hint) continue;
    const key = hint.toLowerCase();
    if (seen.has(key)) continue;
    const added = length + (hints.length ? 2 : 0) + hint.length;
    if (hints.length >= HINTS_MAX_ITEMS || added > HINTS_MAX_CHARS) break;
    seen.add(key);
    hints.push(hint);
    length = added;
  }
  return hints;
}

export function hintsAttribute(restaurant: Restaurant): string {
  return buildHints(restaurant).join(", ");
}
