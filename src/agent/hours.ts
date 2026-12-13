import { WEEKDAY_NAMES, formatSpokenTime, type Weekday } from "../datetime.js";
import type { Restaurant, ServiceWindow } from "../restaurant.js";

const DAY_ES: Record<Weekday, string> = {
  monday: "lunes",
  tuesday: "martes",
  wednesday: "miércoles",
  thursday: "jueves",
  friday: "viernes",
  saturday: "sábado",
  sunday: "domingo",
};

const SERVICE_ES: Record<ServiceWindow["service"], string> = {
  dinner: "la cena",
  lunch: "la comida",
  brunch: "el brunch",
};

export function speakDayHoursEs(restaurant: Restaurant, day: Weekday): string {
  const windows = restaurant.hours[day];
  if (!windows.length) return `El ${DAY_ES[day]} estamos cerrados.`;
  const when = windows.map((window) => `${SERVICE_ES[window.service]} de ${formatSpokenTime(window.open)} a ${formatSpokenTime(window.close)}`).join(" y ");
  return `El ${DAY_ES[day]} abrimos para ${when}.`;
}

export function speakDayHours(restaurant: Restaurant, day: Weekday): string {
  const windows = restaurant.hours[day];
  const label = capitalize(day);
  if (!windows.length) {
    const next = nextOpen(restaurant, day);
    return next
      ? `We're closed on ${label}s. ${capitalize(next.day)} ${next.blurb}.`
      : `We're closed on ${label}s.`;
  }
  return `${label} we're open for ${describeWindows(windows)}.`;
}

export function speakWeekHours(restaurant: Restaurant): string {
  const parts: string[] = [];
  let index = 0;
  while (index < WEEKDAY_NAMES.length) {
    const key = signature(restaurant.hours[WEEKDAY_NAMES[index]]);
    let end = index;
    while (end + 1 < WEEKDAY_NAMES.length && signature(restaurant.hours[WEEKDAY_NAMES[end + 1]]) === key) end += 1;
    const label =
      index === end
        ? capitalize(WEEKDAY_NAMES[index])
        : `${capitalize(WEEKDAY_NAMES[index])} through ${capitalize(WEEKDAY_NAMES[end])}`;
    const windows = restaurant.hours[WEEKDAY_NAMES[index]];
    parts.push(windows.length ? `${label}, ${describeWindows(windows)}` : `${label}, we're closed`);
    index = end + 1;
  }
  return `${parts.join(". ")}.`;
}

function describeWindows(windows: ServiceWindow[]): string {
  return windows
    .map((window) => `${window.service} from ${formatSpokenTime(window.open)} to ${formatSpokenTime(window.close)}`)
    .join(", and ");
}

function signature(windows: ServiceWindow[]): string {
  return windows.map((window) => `${window.service}|${window.open}|${window.close}`).join(";") || "closed";
}

function nextOpen(restaurant: Restaurant, from: Weekday): { day: Weekday; blurb: string } | null {
  const start = WEEKDAY_NAMES.indexOf(from);
  for (let step = 1; step <= 7; step += 1) {
    const day = WEEKDAY_NAMES[(start + step) % 7];
    const windows = restaurant.hours[day];
    if (windows.length) return { day, blurb: describeWindows(windows) };
  }
  return null;
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
