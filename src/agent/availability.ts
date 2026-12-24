import {
  clockInZone,
  formatSpokenTime,
  minutesOfDay,
  padTime,
  todayIso,
  weekdayNameFromIso,
} from "../datetime.js";
import type { Restaurant, ServiceWindow } from "../restaurant.js";
import type { Store } from "../store.js";

export type Availability =
  | { ok: true; available: true; seatsRemaining: number }
  | {
      ok: true;
      available: false;
      reason: "closed" | "past" | "too_large" | "full" | "too_late";
      alternatives: string[];
      message: string;
    };

/** For dinner-only days (all windows start at or after noon), treat ambiguous AM times like 07:45 as PM (19:45). */
export function normalizeServiceTime(restaurant: Restaurant, date: string, time: string): string {
  const windows = windowsFor(restaurant, date);
  if (!windows.length) return time;
  const mins = minutesOfDay(time);
  if (mins >= 12 * 60) return time;
  if (!windows.every((w) => minutesOfDay(w.open) >= 12 * 60)) return time;
  const pmMins = mins + 12 * 60;
  if (pmMins >= 24 * 60) return time;
  const pmTime = padTime(Math.floor(pmMins / 60), pmMins % 60);
  if (windows.some((w) => pmMins >= minutesOfDay(w.open) && pmMins <= minutesOfDay(w.close))) {
    return pmTime;
  }
  return time;
}

export function evaluateAvailability(
  restaurant: Restaurant,
  store: Store,
  date: string,
  rawTime: string,
  partySize: number,
  now: Date,
  excludeReservationId?: string,
): Availability {
  const time = normalizeServiceTime(restaurant, date, rawTime);
  if (partySize > restaurant.policies.maxPartyOnPhone) {
    return {
      ok: true,
      available: false,
      reason: "too_large",
      alternatives: [],
      message: restaurant.policies.largeParty,
    };
  }
  const today = todayIso(now, restaurant.timezone);
  if (date < today || (date === today && time <= clockInZone(now, restaurant.timezone))) {
    return {
      ok: true,
      available: false,
      reason: "past",
      alternatives: [],
      message: "That time has already passed.",
    };
  }
  const windows = windowsFor(restaurant, date);
  if (!windows.length) {
    return {
      ok: true,
      available: false,
      reason: "closed",
      alternatives: [],
      message: `We're closed that day.`,
    };
  }
  const window = windows.find((item) => fitsWindow(item, time, restaurant.policies.lastSeatingMinutesBeforeClose));
  if (!window) {
    const alternatives = suggest(restaurant, store, date, time, partySize, excludeReservationId).slice(0, 3);
    const late = windows.some((item) => minutesOfDay(time) >= minutesOfDay(item.open) && minutesOfDay(time) <= minutesOfDay(item.close));
    return {
      ok: true,
      available: false,
      reason: late ? "too_late" : "closed",
      alternatives,
      message: late
        ? `The last seating is ${restaurant.policies.lastSeatingMinutesBeforeClose} minutes before close.`
        : "That time is outside service.",
    };
  }
  const used = store.seatsUsed(date, time, excludeReservationId);
  const remaining = restaurant.capacity.seatsPerSlot - used;
  if (remaining < partySize) {
    const alternatives = suggest(restaurant, store, date, time, partySize, excludeReservationId).filter((slot) => slot !== time).slice(0, 3);
    return {
      ok: true,
      available: false,
      reason: "full",
      alternatives,
      message: `${formatSpokenTime(time)} is booked up for a party of ${partySize}.`,
    };
  }
  return { ok: true, available: true, seatsRemaining: remaining - partySize };
}

export function suggest(restaurant: Restaurant, store: Store, date: string, around: string, partySize: number, excludeReservationId?: string): string[] {
  const windows = windowsFor(restaurant, date);
  const slots: string[] = [];
  for (const window of windows) {
    const last = minutesOfDay(window.close) - restaurant.policies.lastSeatingMinutesBeforeClose;
    for (let cursor = minutesOfDay(window.open); cursor <= last; cursor += 30) {
      const slot = padTime(Math.floor(cursor / 60), cursor % 60);
      if (store.seatsUsed(date, slot, excludeReservationId) + partySize <= restaurant.capacity.seatsPerSlot) slots.push(slot);
    }
  }
  const target = minutesOfDay(around);
  return slots.sort((a, b) => Math.abs(minutesOfDay(a) - target) - Math.abs(minutesOfDay(b) - target) || a.localeCompare(b));
}

function windowsFor(restaurant: Restaurant, date: string): ServiceWindow[] {
  const day = weekdayNameFromIso(date, restaurant.timezone);
  return restaurant.hours[day] ?? [];
}

function fitsWindow(window: ServiceWindow, time: string, lastSeatingMinutes: number): boolean {
  const timeMinutes = minutesOfDay(time);
  return timeMinutes >= minutesOfDay(window.open) && timeMinutes <= minutesOfDay(window.close) - lastSeatingMinutes;
}

export function speakAlternatives(slots: string[]): string {
  const spoken = slots.map((slot) => formatSpokenTime(slot));
  if (!spoken.length) return "I don't have another time that evening.";
  if (spoken.length === 1) return `I can do ${spoken[0]}.`;
  if (spoken.length === 2) return `I can do ${spoken[0]} or ${spoken[1]}.`;
  return `I can do ${spoken.slice(0, -1).join(", ")}, or ${spoken[spoken.length - 1]}.`;
}
