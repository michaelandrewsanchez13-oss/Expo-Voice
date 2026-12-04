import { formatSpokenDate } from "../datetime.js";
import type { Restaurant } from "../restaurant.js";
import type { LeadTemperature } from "../types.js";

export type DraftInput = {
  contactName: string;
  eventDate: string;
  guestCount: number;
  location: string;
  occasion: string;
  budgetPerPerson: number;
  dietaryNeeds: string;
  temperature: LeadTemperature;
  score: number;
  reasons: string[];
  now: Date;
};

export function draftQuote(restaurant: Restaurant, input: DraftInput): string {
  const when = formatSpokenDate(input.eventDate, restaurant.timezone, input.now);
  const food = input.budgetPerPerson * input.guestCount;
  const starters = restaurant.menu.filter((item) => item.course === "starter").slice(0, 2);
  const mains = restaurant.menu.filter((item) => item.course === "main").slice(0, 2);
  const dessert = restaurant.menu.find((item) => item.course === "dessert");
  const shape = [...starters, ...mains, ...(dessert ? [dessert] : [])]
    .map((item) => `- ${item.name} ($${item.price})`)
    .join("\n");
  return [
    `${restaurant.name} — catering quote outline`,
    "Status: PENDING OWNER APPROVAL",
    `Occasion: ${input.occasion}`,
    `Date: ${when}`,
    `Guests: ${input.guestCount}`,
    `Location: ${input.location}`,
    `Budget: $${input.budgetPerPerson} per person (about $${food.toLocaleString("en-US")} of food before tax, service, and rentals)`,
    `Dietary: ${withAllergyCaveat(input.dietaryNeeds)}`,
    `Lead temperature: ${input.temperature} (score ${input.score})`,
    `Why: ${input.reasons.join("; ")}`,
    "Menu shape to confirm with the kitchen:",
    shape,
    "Do not send the follow-up text until you approve it.",
  ].join("\n");
}

function withAllergyCaveat(needs: string): string {
  if (/not an allergen-safety guarantee/i.test(needs)) return needs;
  return `${needs}. Flag for the chef. This is not an allergen-safety guarantee.`;
}

function guestDietary(needs: string): string {
  const short = needs.replace(/\s*Flag for the chef\..*$/i, "").replace(/\s+/g, " ").trim();
  return short.endsWith(".") ? short : `${short}.`;
}

export function draftFollowUp(restaurant: Restaurant, input: DraftInput): string {
  const when = formatSpokenDate(input.eventDate, restaurant.timezone, input.now);
  const first = input.contactName.trim().split(/\s+/)[0] || "there";
  const dietary = /no allergies/i.test(input.dietaryNeeds)
    ? ""
    : ` We'll flag this for the chef: ${guestDietary(input.dietaryNeeds)} We can't guarantee an allergen-free kitchen.`;
  return `Hi ${first}, this is ${restaurant.name}. Thank you for calling about the ${input.occasion} on ${when} for ${input.guestCount} guests at ${input.location}. We're sketching a menu around $${input.budgetPerPerson} per person.${dietary} Reply if the date still works. Nothing is booked until the owner confirms.`;
}
