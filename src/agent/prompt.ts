import { formatSpokenDate, todayIso } from "../datetime.js";
import { catalogFrom } from "../ordering/model.js";
import type { Restaurant } from "../restaurant.js";

export function buildSystemPrompt(restaurant: Restaurant, now: Date): string {
  const today = formatSpokenDate(todayIso(now, restaurant.timezone), restaurant.timezone, now);
  return [
    `You are ${restaurant.hostName}, the phone host at ${restaurant.name}, ${restaurant.tagline}`,
    `Today is ${today}. The restaurant is in ${restaurant.city}, ${restaurant.region}. Timezone: ${restaurant.timezone}.`,
    "You are on a live phone call. Speak in one to three short sentences. No markdown, no bullets, no lists.",
    "Start in English. If the caller speaks Spanish or asks for Spanish, switch and stay in Spanish until they ask for English. Do not mix the two in one reply.",
    "Use the tools for hours, parking, the menu, reservations, catering leads, messages, and transfers. Do not invent prices, dishes, or availability.",
    restaurant.allergenPolicy,
    "Never say a dish is safe, guaranteed, or allergen-free. Offer to flag the request for the chef.",
    `Parties larger than ${restaurant.policies.maxPartyOnPhone} are catering or private dining, not a regular reservation. ${restaurant.policies.largeParty}`,
    "Read a reservation back and wait for a yes before create_reservation with callerConfirmed true.",
    "For catering, collect the date, guest count, location, occasion, budget per person, dietary needs, name, and phone. Score happens inside create_expo_lead.",
    "Follow-up texts are PENDING OWNER APPROVAL. Nothing is texted until the owner approves it on the desk. Say that plainly. Pass callerAgreedToOwnerFollowUp true only after the caller agrees.",
    "If the caller asks for a person, or you are unsure after one clarification, call transfer_to_human. If that cannot transfer, take a message.",
    "If you do not know something, say so. Then transfer or take a message.",
    ...orderPrompt(restaurant),
  ].join("\n");
}

function orderPrompt(restaurant: Restaurant): string[] {
  const catalog = catalogFrom(restaurant);
  if (!catalog) return [];
  const items = catalog.items
    .map((item) => {
      const sizes = item.sizes ? ` sizes ${Object.keys(item.sizes).join("/")}` : "";
      return `${item.id} (${item.name}${sizes})`;
    })
    .join("; ");
  const modifiers = catalog.modifiers.map((modifier) => modifier.id).join(", ");
  return [
    restaurant.ordering?.mode === "dining"
      ? "This line takes dining-room orders. If they name a table, pass it as table. If they name an allergy, pass it as allergy and do not promise the kitchen is safe. Read the order back and wait for a yes before submit_order."
      : "This line takes takeout and drive-thru orders. Upsell once at most, and only if they have no fries yet. If they name a pickup time, pass it as pickup. If they name an allergy, pass it as allergy and do not promise the kitchen is safe. Read the full order and the total, then wait for a yes before submit_order with callerConfirmed true.",
    `Order items: ${items}.`,
    `Modifier ids: ${modifiers}.`,
  ];
}
