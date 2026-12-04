import type { SmsSender } from "./sms.js";
import type { Store } from "./store.js";

export type ActionResult =
  | { ok: true; status: "approved_sent"; sid: string }
  | { ok: true; status: "declined" }
  | { ok: false; error: "not_found" | "already_sent" | "already_declined" | "sms_not_configured" | "sms_failed"; detail?: string };

export async function approveLead(store: Store, sms: SmsSender, id: string, now = new Date()): Promise<ActionResult> {
  const lead = store.getLead(id);
  if (!lead) return { ok: false, error: "not_found" };
  if (lead.status === "approved_sent") return { ok: false, error: "already_sent" };
  if (lead.status === "declined") return { ok: false, error: "already_declined" };
  if (!sms.configured) return { ok: false, error: "sms_not_configured" };
  try {
    const sent = await sms.send(lead.contactPhone, lead.followUpText);
    store.updateLead(id, {
      status: "approved_sent",
      approvedAt: now.toISOString(),
      sentAt: now.toISOString(),
      smsSid: sent.sid,
    });
    return { ok: true, status: "approved_sent", sid: sent.sid };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "SMS failed";
    return { ok: false, error: "sms_failed", detail };
  }
}

export function declineLead(store: Store, id: string, now = new Date()): ActionResult {
  const lead = store.getLead(id);
  if (!lead) return { ok: false, error: "not_found" };
  if (lead.status === "approved_sent") return { ok: false, error: "already_sent" };
  if (lead.status === "declined") return { ok: true, status: "declined" };
  store.updateLead(id, { status: "declined", declinedAt: now.toISOString() });
  return { ok: true, status: "declined" };
}
