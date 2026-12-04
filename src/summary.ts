import { formatSpokenDate, formatSpokenTime } from "./datetime.js";
import type { Restaurant } from "./restaurant.js";
import type { Store } from "./store.js";
import type { CallLog } from "./types.js";

export function buildSummary(call: CallLog, store: Store, restaurant: Restaurant, now: Date): string {
  const parts: string[] = [];
  if (call.reservationId) {
    const reservation = store.getReservation(call.reservationId);
    if (reservation) {
      parts.push(
        `Booked ${reservation.partySize} under ${reservation.name} on ${formatSpokenDate(reservation.date, restaurant.timezone, now)} at ${formatSpokenTime(reservation.time)}. Confirmation ${reservation.code}.`,
      );
    }
  }
  if (call.leadId) {
    const lead = store.getLead(call.leadId);
    if (lead) {
      const label = lead.temperature.charAt(0).toUpperCase() + lead.temperature.slice(1);
      parts.push(
        `${label} catering lead for ${lead.contactName}, ${lead.occasion}, ${lead.guestCount} guests, pending owner approval.`,
      );
    }
  }
  if (call.orderId) {
    const order = store.getOrder(call.orderId);
    if (order) {
      const dollars = (order.totalCents / 100).toFixed(2);
      parts.push(`${order.service} ticket ${order.code}, ${order.lines.length} lines, total $${dollars}.`);
    }
  }
  if (call.messageId) {
    const message = store.messages.find((item) => item.id === call.messageId);
    if (message) parts.push(`Message from ${message.callerName}.`);
  }
  if (call.outcome === "transfer") parts.push("Transfer requested to the host stand.");
  if (call.allergyNotes.length) parts.push("Allergy note flagged for the chef.");
  if (!parts.length) {
    const last = [...call.transcript].reverse().find((turn) => turn.role === "user");
    return last ? `Asked: ${last.text}` : "Call connected.";
  }
  return parts.join(" ");
}
