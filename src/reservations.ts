import type { Restaurant } from "./restaurant.js";
import type { Store } from "./store.js";
import type { Reservation } from "./types.js";
import { evaluateAvailability, normalizeServiceTime } from "./agent/availability.js";

export type ReservationQuery = { name?: string; phone?: string; date?: string };

export type ModifyInput = { id: string; date?: string; time?: string; partySize?: number; notes?: string };

export type ModifyResult =
  | { ok: true; available: true; reservation: Reservation; previous: Pick<Reservation, "date" | "time" | "partySize"> }
  | {
      ok: false;
      available: false;
      reason: "not_found" | "nothing_to_change" | "closed" | "past" | "too_large" | "full" | "too_late";
      message: string;
      alternatives: string[];
      alternativeDate?: string;
    };

export function findReservations(store: Store, query: ReservationQuery): Reservation[] {
  if (!query.name?.trim() && !(query.phone ?? "").replace(/\D/g, "") && !query.date) return [];
  return store.findReservations(query);
}

/**
 * Move or change a reservation in place. The reservation's own seats are excluded from the
 * availability check, so changing time or party size within a slot never blocks itself.
 * The record keeps its id, so the old slot's seats are freed and the new slot's taken atomically.
 */
export function modifyReservation(restaurant: Restaurant, store: Store, input: ModifyInput, now: Date): ModifyResult {
  const current = store.getReservation(input.id);
  if (!current || current.status !== "confirmed" || current.restaurantId !== restaurant.id) {
    return { ok: false, available: false, reason: "not_found", message: "I couldn't find that reservation.", alternatives: [] };
  }
  if (input.date === undefined && input.time === undefined && input.partySize === undefined && input.notes === undefined) {
    return { ok: false, available: false, reason: "nothing_to_change", message: "Tell me the new day, time, or party size.", alternatives: [] };
  }
  const date = input.date ?? current.date;
  const time = normalizeServiceTime(restaurant, date, input.time ?? current.time);
  const partySize = input.partySize ?? current.partySize;
  const previous = { date: current.date, time: current.time, partySize: current.partySize };

  const slotChanged = date !== current.date || time !== current.time || partySize !== current.partySize;
  if (slotChanged) {
    const slot = evaluateAvailability(restaurant, store, date, time, partySize, now, current.id);
    if (!slot.available) {
      return {
        ok: false,
        available: false,
        reason: slot.reason,
        message: slot.message,
        alternatives: slot.alternatives,
        alternativeDate: date,
      };
    }
  }
  const patch: Partial<Reservation> = { date, time, partySize, updatedAt: now.toISOString() };
  if (input.notes !== undefined) {
    const incoming = input.notes.trim();
    const existing = current.notes.trim();
    // Keep earlier notes (such as allergies) and append the new special request unless it is already saved.
    patch.notes = !existing ? incoming : !incoming || existing.toLowerCase().includes(incoming.toLowerCase()) ? existing : `${existing} ${incoming}`;
  }
  const updated = store.updateReservation(current.id, patch) ?? current;
  return { ok: true, available: true, reservation: updated, previous };
}

export function cancelReservation(store: Store, id: string, now: Date): { ok: true; reservation: Reservation } | { ok: false; error: "not_found"; message: string } {
  const current = store.getReservation(id);
  if (!current || current.status !== "confirmed") {
    return { ok: false, error: "not_found", message: "I couldn't find an active reservation to cancel." };
  }
  const reservation = store.updateReservation(id, { status: "canceled", canceledAt: now.toISOString() }) ?? current;
  return { ok: true, reservation };
}
