import type { MenuItem, Restaurant } from "../restaurant.js";

const STOP = new Set(["the", "and", "with", "for", "have", "what", "does", "how", "much", "menu", "about", "your"]);

export type MenuSearch = {
  items: MenuItem[];
  allergenQuestion: boolean;
};

export function searchMenu(restaurant: Restaurant, query: string): MenuSearch {
  const q = query.toLowerCase();
  const allergenQuestion = /\ballerg|shellfish|peanut|\bnut\b|dairy|gluten|\bsafe\b/.test(q);
  let pool = restaurant.menu.slice();
  if (/\bvegan\b/.test(q)) pool = pool.filter((item) => item.tags.includes("vegan"));
  else if (/\bvegetarian\b/.test(q)) {
    pool = pool.filter((item) => item.tags.includes("vegetarian") || item.tags.includes("vegan"));
  }
  if (/\bgluten[-\s]?free\b|\bno gluten\b/.test(q)) {
    pool = pool.filter((item) => item.tags.includes("gluten-free") && !item.allergens.includes("gluten"));
  }

  const tokens = q.split(/[^a-z0-9]+/).filter((token) => token.length > 2 && !STOP.has(token));
  const ranked = pool
    .map((item) => {
      const name = [item.name, item.description, ...(item.order?.phrases ?? [])].join(" ").toLowerCase();
      let score = 0;
      if (q.includes(name)) score += 5;
      for (const token of tokens) {
        if (name.includes(token)) score += 2;
      }
      return { item, score };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score);

  if (ranked.length) return { items: ranked.slice(0, 3).map((row) => row.item), allergenQuestion };
  const dietary = /\bvegetarian\b|\bvegan\b|\bgluten/.test(q);
  if (dietary) return { items: pool.slice(0, 3), allergenQuestion };
  return { items: [], allergenQuestion };
}

export function dollars(amount: number): string {
  return Number.isInteger(amount) ? `${amount} dollars` : `${amount.toFixed(2)} dollars`;
}

export function speakMenu(restaurant: Restaurant, query: string): { text: string; note: string | null } {
  const { items, allergenQuestion } = searchMenu(restaurant, query);
  if (!items.length) {
    const samples = restaurant.menu
      .filter((item) => item.course === "main")
      .slice(0, 2)
      .map((item) => item.name)
      .join(" and the ");
    return {
      text: `I don't see that on the ${restaurant.name} menu. I can tell you about the ${samples}.`,
      note: null,
    };
  }
  const named = items.filter((item) => {
    const name = item.name.toLowerCase();
    return query.toLowerCase().includes(name) || name.split(/\s+/).some((word) => word.length > 4 && query.toLowerCase().includes(word));
  });
  const chosen = (named.length ? named : items).slice(0, named.length ? 1 : 2);
  const asked = askedAllergens(query);
  const sentences = chosen.map((item) => {
    const diet = item.tags.includes("vegan") ? " It's vegan." : item.tags.includes("vegetarian") ? " It's vegetarian." : "";
    const listed = item.allergens.length
      ? ` The menu lists ${joinWords(item.allergens)}.`
      : " No major allergens are listed on this dish.";
    const absent = asked.filter((allergen) => !item.allergens.includes(allergen));
    const absentSpeech = absent.length ? ` ${capitalize(joinWords(absent))} is not listed as an ingredient.` : "";
    return `${item.name} is ${dollars(item.price)}.${diet}${allergenQuestion ? `${listed}${absentSpeech}` : ""}`;
  });
  let text = sentences.join(" ");
  let note: string | null = null;
  if (allergenQuestion) {
    text += " I can't guarantee it's free of that allergen. The kitchen isn't allergen-free. I can flag it for the chef.";
    note = `Allergy question on the call: ${query.trim()}`;
  }
  return { text, note };
}

function joinWords(words: string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

function capitalize(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function askedAllergens(query: string): string[] {
  const lower = query.toLowerCase();
  const found: string[] = [];
  if (/\bshellfish\b/.test(lower)) found.push("shellfish");
  if (/\bpeanuts?\b/.test(lower)) found.push("peanut");
  if (/\bnuts?\b/.test(lower)) found.push("nuts");
  if (/\bdairy\b|\bmilk\b/.test(lower)) found.push("dairy");
  if (/\bgluten\b/.test(lower)) found.push("gluten");
  if (/\beggs?\b/.test(lower)) found.push("egg");
  if (/\bfish\b/.test(lower)) found.push("fish");
  return found;
}
