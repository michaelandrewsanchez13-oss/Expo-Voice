import { parseDateExpression, parseTimeExpression, type Weekday } from "../datetime.js";
import { extractPhone, parseNumberToken } from "../phones.js";
import { serviceAreaMatch, type Restaurant } from "../restaurant.js";

const WEEKDAYS: Weekday[] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

const WEEKDAY_ES: Record<string, Weekday> = {
  lunes: "monday",
  martes: "tuesday",
  miercoles: "wednesday",
  miércoles: "wednesday",
  jueves: "thursday",
  viernes: "friday",
  sabado: "saturday",
  sábado: "saturday",
  domingo: "sunday",
};

export function mentionedWeekday(text: string): Weekday | null {
  const lower = text.toLowerCase();
  const folded = lower.normalize("NFD").replace(/\p{M}/gu, "");
  for (const [name, day] of Object.entries(WEEKDAY_ES)) {
    if (new RegExp(`\\b${name.normalize("NFD").replace(/\p{M}/gu, "")}\\b`).test(folded)) return day;
  }
  return WEEKDAYS.find((day) => new RegExp(`\\b${day}\\b`).test(lower)) ?? null;
}

export function isTransferRequest(text: string): boolean {
  return /\b(real person|transfer me|host stand|speak to (?:a |the )?(?:person|human|manager|host)|talk to (?:a |the )?(?:person|human|manager|host)|(?:the|a) manager)\b/i.test(
    text,
  );
}

export function isYes(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  if (/^(yes|yeah|yep|yup|sure|ok|okay|correct|confirm|go ahead|book it|do it|that's right|that is right|sounds good|si|sí|claro|adelante)\b/.test(trimmed)) {
    return true;
  }
  return /\b(yes, please|please book|go ahead and book|have the owner text)\b/.test(trimmed);
}

export function isNo(text: string): boolean {
  return /^(no|nope|wait|hold on|change|don't|do not)\b/i.test(text.trim());
}

export function isGoodbye(text: string): boolean {
  return /^(bye|goodbye|that's all|that is all|nothing else|no thanks|i'm good|im good|adios|adiós|hasta luego)\b/i.test(text.trim());
}

export function mentionsHours(text: string): boolean {
  return /\b(hours|open|opened|close|closed|closing|horario|abren|cierran|abierto)\b/i.test(text);
}

export function mentionsParking(text: string): boolean {
  return /\bpark(?:ing)?\b/i.test(text);
}

export function mentionsLocation(text: string): boolean {
  return /\b(where|address|located|location|directions)\b/i.test(text);
}

export function mentionsReservation(text: string): boolean {
  return /\b(reservation|reserve|table for|book a table|a table)\b/i.test(text);
}

export function mentionsCatering(text: string): boolean {
  return /\b(catering|private event|private dining|rehearsal|wedding|buyout|buy out|corporate event|large party)\b/i.test(text);
}

export function mentionsMenu(text: string): boolean {
  return /\b(menu|serve|vegetarian|vegan|gluten|allerg|shellfish|price|how much|cost|dollars)\b/i.test(text);
}

export function extractPartySize(text: string): number | undefined {
  const match = text.match(/\b(?:table for|party of|reservation for|book for|for)\s+(\d{1,3}|[a-z]+)\s*(?:people|guests|top)?\b/i);
  if (!match) return undefined;
  const value = parseNumberToken(match[1]);
  if (value == null || value < 1 || value > 500) return undefined;
  return value;
}

export function extractGuestCount(text: string): number | undefined {
  const match = text.match(/\b(\d{1,3})\s+guests?\b(?!\s+(?:need|are|with|have))/i);
  if (match) return Number(match[1]);
  return extractPartySize(text);
}

export function extractBudget(text: string): number | undefined {
  const direct = text.match(/\bbudget(?:\s+is|\s+of)?\s+\$?\s*(\d{2,4})\b/i);
  if (direct) return Number(direct[1]);
  const per = text.match(/\$?\s*(\d{2,4})\s*(?:dollars|bucks)?\s*(?:a|per)\s+person\b/i);
  if (per) return Number(per[1]);
  return undefined;
}

export function extractOccasion(text: string): string | undefined {
  const pairs: Array<[RegExp, string]> = [
    [/rehearsal/, "rehearsal dinner"],
    [/wedding/, "wedding"],
    [/birthday/, "birthday"],
    [/corporate|offsite|company dinner/, "corporate dinner"],
    [/anniversary/, "anniversary"],
    [/holiday|christmas|new year/, "holiday party"],
    [/buyout|buy out/, "buyout"],
    [/private dining|private event|private party/, "private dining"],
  ];
  const lower = text.toLowerCase();
  return pairs.find(([pattern]) => pattern.test(lower))?.[1];
}

export function extractLocation(text: string, restaurant: Restaurant): string | undefined {
  const city = serviceAreaMatch(text, restaurant);
  if (/\b(at the restaurant|in the restaurant)\b/i.test(text)) {
    return city ? `At the restaurant, ${city}` : `At ${restaurant.name}`;
  }
  if (city && /\b(house|home)\b/i.test(text)) return `a private home in ${city}`;
  if (city && /\boffice\b/i.test(text)) return `Office in ${city}`;
  if (city) return city;
  return undefined;
}

export function extractDietary(text: string): string | undefined {
  const lower = text.toLowerCase();
  const mentionsNeed =
    /gluten|shellfish|peanut|\bnut\b|dairy|vegan|vegetarian/.test(lower);
  if (/\bno (?:food )?allerg|no dietary|no restrictions|\bnone\b/.test(lower) && !mentionsNeed) {
    return "No allergies mentioned";
  }
  const count = lower.match(/\b(\d+|two|three|four|one|five)\s+guests?\b/);
  const prefix = count ? `${parseNumberToken(count[1]) ?? count[1]} guests` : "Guest request";
  const notes: string[] = [];
  if (/gluten/.test(lower)) notes.push(`${prefix} gluten-free`);
  if (/shellfish/.test(lower)) notes.push("shellfish allergy");
  if (/peanut|\bnut/.test(lower)) notes.push("nut allergy");
  if (/dairy|lactose/.test(lower)) notes.push("dairy noted");
  if (/vegan/.test(lower)) notes.push("vegan");
  else if (/\bvegetarian\b/.test(lower)) notes.push("vegetarian");
  if (!notes.length) return undefined;
  return notes.join(", ");
}

export function readyToBook(text: string): boolean {
  return /\b(ready to book|send (?:me |us )?a quote|like to book|want to book)\b/i.test(text);
}

export function extractPersonName(text: string): string | undefined {
  const labeled = text.match(
    /\b(?:my name is|this is|it's|it is|i'm|i am|name is)\s+([A-Za-z][a-zA-Z'-]+(?:\s+[A-Za-z][a-zA-Z'-]+){0,2})/i,
  );
  if (labeled) {
    const parts = labeled[1].split(/\s+/).filter((part) => !/^(at|on|from|and|the)$/i.test(part));
    if (parts.length) return titleName(parts.slice(0, 3).join(" "));
  }
  const withoutPhone = text.replace(/(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]*)\d{3}[\s.-]*\d{4}/, " ");
  const words = withoutPhone
    .replace(/[^A-Za-z' -]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length < 2 || words.length > 3) return undefined;
  if (!words.every((word) => /^[A-Z][a-zA-Z'-]+$/.test(word))) return undefined;
  return words.join(" ");
}

function titleName(value: string): string {
  return value
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function dateFromUtterance(text: string, timeZone: string, now: Date): string | null {
  return parseDateExpression(text, timeZone, now);
}

export function timeFromUtterance(text: string): string | null {
  return parseTimeExpression(text);
}

export { extractPhone };
