const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;

export type Weekday = (typeof WEEKDAYS)[number];

const MONTHS: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

export function todayIso(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) {
    throw new Error("Could not read the calendar date");
  }
  return `${year}-${month}-${day}`;
}

export function addDaysIso(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

export function weekdayIndexFromIso(iso: string, timeZone: string): number {
  const name = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone,
  })
    .format(new Date(`${iso}T20:00:00Z`))
    .toLowerCase();
  const index = WEEKDAYS.indexOf(name as Weekday);
  if (index < 0) throw new Error(`Unknown weekday ${name}`);
  return index;
}

export function onOrAfterWeekday(iso: string, weekday: number, timeZone: string): string {
  const current = weekdayIndexFromIso(iso, timeZone);
  const delta = (weekday - current + 7) % 7;
  return addDaysIso(iso, delta);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const start = Date.parse(`${fromIso}T00:00:00Z`);
  const end = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

export function formatSpokenTime(hhmm: string): string {
  const [hourText, minuteText] = hhmm.split(":");
  let hour = Number(hourText);
  const minute = Number(minuteText);
  const suffix = hour >= 12 ? "PM" : "AM";
  hour = hour % 12;
  if (hour === 0) hour = 12;
  if (!minute) return `${hour} ${suffix}`;
  return `${hour}:${String(minute).padStart(2, "0")} ${suffix}`;
}

export function formatSpokenDate(iso: string, timeZone: string, now?: Date): string {
  const formatted = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone,
  }).format(new Date(`${iso}T20:00:00Z`));
  const year = iso.slice(0, 4);
  const nowYear = now ? todayIso(now, timeZone).slice(0, 4) : year;
  return year === nowYear ? formatted : `${formatted}, ${year}`;
}

export function minutesOfDay(hhmm: string): number {
  const [hour, minute] = hhmm.split(":").map(Number);
  return hour * 60 + minute;
}

export function padTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function isoFromParts(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

export function parseDateExpression(text: string, timeZone: string, now: Date): string | null {
  const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const monthMatch = text.match(
    /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(20\d{2}))?\b/i,
  );
  if (monthMatch) {
    const month = MONTHS[monthMatch[1].toLowerCase()];
    const day = Number(monthMatch[2]);
    let year = monthMatch[3] ? Number(monthMatch[3]) : Number(todayIso(now, timeZone).slice(0, 4));
    let resolved = isoFromParts(year, month, day);
    if (!resolved) return null;
    if (!monthMatch[3] && resolved < todayIso(now, timeZone)) {
      year += 1;
      resolved = isoFromParts(year, month, day);
    }
    return resolved;
  }

  if (/\btomorrow\b/i.test(text)) return addDaysIso(todayIso(now, timeZone), 1);
  if (/\btoday\b/i.test(text)) return todayIso(now, timeZone);

  for (let index = 0; index < WEEKDAYS.length; index += 1) {
    const name = WEEKDAYS[index];
    if (!new RegExp(`\\b${name}\\b`, "i").test(text)) continue;
    const today = todayIso(now, timeZone);
    const current = weekdayIndexFromIso(today, timeZone);
    let delta = (index - current + 7) % 7;
    if (delta === 0 && new RegExp(`\\bnext\\s+${name}\\b`, "i").test(text)) delta = 7;
    return addDaysIso(today, delta);
  }

  return null;
}

export function parseTimeExpression(text: string): string | null {
  const withMeridian = text.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i);
  if (withMeridian) {
    return to24(Number(withMeridian[1]), withMeridian[2] ? Number(withMeridian[2]) : 0, withMeridian[3]);
  }
  const atHour = text.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\b/i);
  if (atHour) {
    return to24(Number(atHour[1]), atHour[2] ? Number(atHour[2]) : 0, null);
  }
  return null;
}

function to24(hour: number, minute: number, meridian: string | null): string | null {
  if (minute > 59 || hour > 23) return null;
  let next = hour;
  const marker = meridian?.toLowerCase().replace(/\./g, "") ?? null;
  if (marker === "pm" && next < 12) next += 12;
  if (marker === "am" && next === 12) next = 0;
  if (marker === "am" && next > 12) return null;
  if (marker === "pm" && hour > 12) return null;
  if (!marker) {
    if (next >= 13) {
      // already 24-hour
    } else if (next >= 1 && next <= 11) {
      next += 12;
    }
  }
  if (next > 23) return null;
  return padTime(next, minute);
}

export function weekdayNameFromIso(iso: string, timeZone: string): Weekday {
  return WEEKDAYS[weekdayIndexFromIso(iso, timeZone)];
}

export function clockInZone(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  let hour = parts.find((part) => part.type === "hour")?.value ?? "00";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00";
  if (hour === "24") hour = "00";
  return `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
}

export function isWeekdayName(value: string): value is Weekday {
  return (WEEKDAYS as readonly string[]).includes(value);
}

export const WEEKDAY_NAMES = WEEKDAYS;
