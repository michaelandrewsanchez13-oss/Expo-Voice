import { formatSpokenDate, formatSpokenTime } from "./datetime.js";
import { speakPhone } from "./phones.js";
import type { Restaurant } from "./restaurant.js";
import type { CallLog, KitchenTicket, Lead, Reservation } from "./types.js";

export type DeskData = {
  restaurant: Restaurant;
  leads: Lead[];
  reservations: Reservation[];
  orders: KitchenTicket[];
  calls: CallLog[];
  messages: number;
  smsConfigured: boolean;
  demoRoutes: boolean;
  token: string | null;
  notice: string | null;
  providerLabel: string;
};

export function renderDesk(data: DeskData): string {
  const tokenField = data.token ? `<input type="hidden" name="token" value="${escapeHtml(data.token)}" />` : "";
  const pending = data.leads.filter((lead) => lead.status === "pending_owner_approval");
  const decided = data.leads.filter((lead) => lead.status !== "pending_owner_approval");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(data.restaurant.name)} desk · Expo Voice</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='3' fill='%2330402c'/%3E%3C/svg%3E" />
  <style>
    :root { color-scheme: light; --paper: #f3ecdf; --ink: #241c16; --olive: #30402c; --copper: #9a4124; --card: #fffaf3; --line: #e4d7c6; --hot: #9a3412; --warm: #8a5a12; --cold: #3d4c5c; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--paper); color: var(--ink); font-family: "Avenir Next", "Segoe UI", sans-serif; }
    header { background: var(--olive); color: #f6f1e7; }
    header a { color: #f6f1e7; }
    header .wrap, main { max-width: 980px; margin: 0 auto; padding: 0 20px; }
    header .wrap { padding-top: 28px; padding-bottom: 22px; }
    .brand { letter-spacing: 0.14em; text-transform: uppercase; font-size: 12px; opacity: 0.8; }
    h1 { font-family: Palatino, "Palatino Linotype", Georgia, serif; font-weight: 500; font-size: 40px; margin: 6px 0 4px; }
    h2 { font-family: Palatino, Georgia, serif; font-weight: 500; font-size: 28px; margin: 0 0 12px; }
    p { line-height: 1.45; }
    .sub { margin: 0; max-width: 62ch; color: #efe6d6; }
    .meta { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
    .pill { border: 1px solid rgba(255,255,255,0.3); border-radius: 999px; padding: 4px 10px; font-size: 13px; }
    main { padding: 22px 20px 64px; }
    form.sample { margin: 0 0 22px; }
    .banner { background: #fff; border-left: 4px solid var(--copper); padding: 12px 14px; margin: 0 0 18px; }
    .warn { background: #fff6e8; border: 1px solid #efd3a4; padding: 12px 14px; margin: 0 0 18px; }
    section { margin: 0 0 28px; }
    .card { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 16px; margin: 0 0 12px; }
    .row { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; flex-wrap: wrap; }
    .temp { font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; padding: 3px 8px; border-radius: 999px; color: white; }
    .hot { background: var(--hot); } .warm { background: var(--warm); } .cold { background: var(--cold); }
    .pending { color: var(--copper); font-size: 13px; letter-spacing: 0.06em; text-transform: uppercase; }
    blockquote { margin: 12px 0; padding: 12px 14px; background: #f7f1e6; border-radius: 12px; white-space: pre-wrap; }
    pre { white-space: pre-wrap; font-family: inherit; background: #f7f1e6; padding: 12px; border-radius: 12px; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    button, .ghost { border: 0; border-radius: 999px; padding: 10px 14px; font: inherit; cursor: pointer; }
    button.primary { background: var(--copper); color: white; }
    button.quiet, .ghost { background: transparent; color: var(--ink); border: 1px solid var(--line); }
    .empty { color: #5c5148; }
    details { margin-top: 8px; }
    .when { color: #5c5148; font-size: 14px; }
    @media (max-width: 720px) {
      h1 { font-size: 32px; }
      .actions { flex-direction: column; }
      button, .ghost { width: 100%; }
    }
  </style>
</head>
<body>
  <header>
    <div class="wrap">
      <div class="brand">Expo Voice · RevenueLabs · <a href="/pass">Live pass</a> · <a href="/pos">POS simulator</a> · <a href="/earpiece">Earpiece</a></div>
      <h1>${escapeHtml(data.restaurant.name)} desk</h1>
      <p class="sub">${escapeHtml(data.restaurant.tagline)} Follow-up texts stay here until you approve them. The phone host cannot send one on its own.</p>
      <div class="meta">
        <span class="pill">${countLabel(pending.length, "waiting for approval", "waiting for approval")}</span>
        <span class="pill">${countLabel(data.reservations.length, "reservation", "reservations")}</span>
        <span class="pill">${countLabel(data.orders.length, "order", "orders")}</span>
        <span class="pill">${countLabel(data.calls.length, "call", "calls")}</span>
        <span class="pill">${countLabel(data.messages, "message", "messages")}</span>
        <span class="pill">${escapeHtml(data.providerLabel)}</span>
      </div>
    </div>
  </header>
  <main>
    ${data.notice ? `<div class="banner">${escapeHtml(noticeCopy(data.notice))}</div>` : ""}
    ${data.token ? "" : `<div class="warn">This desk is open because DASHBOARD_TOKEN is blank. Set one before you share the link.</div>`}
    ${data.smsConfigured || data.notice === "sms_not_configured" ? "" : `<div class="warn">Twilio isn't connected, so Approve will not text anyone yet. The draft stays in the queue.</div>`}
    ${
      data.demoRoutes
        ? `<form class="sample" method="post" action="/owner/sample-calls">${tokenField}<button class="ghost" type="submit">Run sample calls</button></form>`
        : ""
    }
    <section>
      <h2>Needs you</h2>
      ${pending.length ? pending.map((lead) => leadCard(lead, data, tokenField, true)).join("") : `<p class="empty">No texts waiting. A catering or large-party call will land here as a draft, still unsent.</p>`}
    </section>
    <section>
      <h2>Reservations</h2>
      ${
        data.reservations.length
          ? data.reservations
              .slice()
              .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))
              .map((reservation) => reservationCard(reservation, data.restaurant))
              .join("")
          : `<p class="empty">No tables booked through the phone yet.</p>`
      }
    </section>
    <section>
      <h2>Counter orders</h2>
      ${
        data.orders.length
          ? data.orders
              .slice()
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .map((order) => orderCard(order))
              .join("")
          : `<p class="empty">No takeout or drive-thru tickets yet.</p>`
      }
    </section>
    <section>
      <h2>Calls</h2>
      ${
        data.calls.length
          ? data.calls
              .slice()
              .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
              .map((call) => callCard(call))
              .join("")
          : `<p class="empty">No calls yet. When someone phones the restaurant, the transcript lands here. You can also run the sample calls above.</p>`
      }
    </section>
    ${
      decided.length
        ? `<section><h2>Already decided</h2>${decided.map((lead) => leadCard(lead, data, tokenField, false)).join("")}</section>`
        : ""
    }
  </main>
</body>
</html>`;
}

export function renderLocked(): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Expo Voice desk</title></head><body style="font-family:Georgia,serif;background:#f3ecdf;padding:40px"><h1>The desk is locked</h1><p>Ask your technical partner for the link with the dashboard token.</p></body></html>`;
}

function leadCard(lead: Lead, data: DeskData, tokenField: string, actionable: boolean): string {
  const when = formatSpokenDate(lead.eventDate, data.restaurant.timezone);
  return `<article class="card">
    <div class="row">
      <strong>${escapeHtml(lead.contactName)} · ${escapeHtml(lead.occasion)}</strong>
      <span class="temp ${lead.temperature}">${escapeHtml(lead.temperature)} · ${lead.score}</span>
    </div>
    <p>${escapeHtml(when)} · ${lead.guestCount} guests · ${escapeHtml(lead.location)} · $${lead.budgetPerPerson} per person</p>
    <p class="when">${escapeHtml(speakPhone(lead.contactPhone))} · ${escapeHtml(statusLabel(lead.status))}${lead.smsSid ? ` · ${escapeHtml(lead.smsSid)}` : ""}</p>
    <p>${escapeHtml(lead.scoreReasons.join(" · "))}</p>
    <p class="pending">Text that will be sent</p>
    <blockquote>${escapeHtml(lead.followUpText)}</blockquote>
    <details><summary>Quote outline</summary><pre>${escapeHtml(lead.quoteOutline)}</pre></details>
    ${
      actionable
        ? `<div class="actions">
            <form method="post" action="/owner/leads/${escapeHtml(lead.id)}/approve">${tokenField}<button class="primary" type="submit">Approve and send text</button></form>
            <form method="post" action="/owner/leads/${escapeHtml(lead.id)}/decline">${tokenField}<button class="quiet" type="submit">Decline</button></form>
          </div>`
        : ""
    }
  </article>`;
}

function orderCard(order: KitchenTicket): string {
  const lines = order.lines
    .map((line) => {
      const size = line.size ? `${line.size} ` : "";
      const mods = line.modifiers.map((modifier) => (modifier.count > 1 ? `${modifier.count} ${modifier.name}` : modifier.name)).join(", ");
      return `${line.quantity} ${size}${line.name}${mods ? ` (${mods})` : ""}`;
    })
    .join("\n");
  return `<article class="card">
    <div class="row"><strong>${escapeHtml(order.code)} · ${escapeHtml(order.service)}</strong><span>$${(order.totalCents / 100).toFixed(2)}</span></div>
    <pre>${escapeHtml(lines)}</pre>
  </article>`;
}

function reservationStatusLabel(reservation: Reservation): string {
  if (reservation.status === "canceled") return " · CANCELED";
  if (reservation.updatedAt) return " · MODIFIED";
  return "";
}

function reservationCard(reservation: Reservation, restaurant: Restaurant): string {
  const when = formatSpokenDate(reservation.date, restaurant.timezone);
  return `<article class="card">
    <div class="row"><strong>${escapeHtml(reservation.name)} · party of ${reservation.partySize}</strong><span>${escapeHtml(reservation.code)}${reservationStatusLabel(reservation)}</span></div>
    <p>${escapeHtml(when)} at ${escapeHtml(formatSpokenTime(reservation.time))} · ${escapeHtml(speakPhone(reservation.phone))}</p>
    ${reservation.notes ? `<p class="when">${escapeHtml(reservation.notes)}</p>` : ""}
  </article>`;
}

function callCard(call: CallLog): string {
  const lines = call.transcript.map((turn) => `${turn.role === "assistant" ? "Host" : "Caller"}: ${turn.text}`).join("\n");
  return `<article class="card">
    <div class="row"><strong>${escapeHtml(call.outcome.replaceAll("_", " "))}</strong><span class="when">${escapeHtml(call.source === "simulator" ? "Sample call" : call.from)}</span></div>
    <p>${escapeHtml(call.summary)}</p>
    ${call.allergyNotes.length ? `<p class="when">${escapeHtml(call.allergyNotes.join(" "))}</p>` : ""}
    <details><summary>Transcript</summary><pre>${escapeHtml(lines)}</pre></details>
  </article>`;
}

function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function statusLabel(status: string): string {
  if (status === "pending_owner_approval") return "PENDING OWNER APPROVAL";
  if (status === "approved_sent") return "Sent";
  if (status === "declined") return "Declined";
  return status.replaceAll("_", " ");
}

function noticeCopy(code: string): string {
  const copy: Record<string, string> = {
    sent: "Approved. The follow-up text was sent.",
    declined: "Declined. Nothing was sent.",
    sms_not_configured: "Twilio isn't connected, so the text stayed in the queue. Nothing was sent.",
    sms_failed: "Twilio didn't accept the text. It is still waiting for approval.",
    already_sent: "That text was already sent.",
    already_declined: "That lead was already declined.",
    not_found: "That lead is no longer on the desk.",
    sample: "Sample calls are on the desk. The catering text is still waiting for your approval.",
    sample_failed: "The sample calls didn't finish. Check the server log.",
  };
  return copy[code] ?? "Updated.";
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
