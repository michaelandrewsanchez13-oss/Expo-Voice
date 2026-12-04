import type { Env } from "../env.js";
import type { SmsSender } from "../sms.js";
import type { KitchenTicket } from "../types.js";

export type KitchenNotifier = {
  notify(ticket: KitchenTicket): Promise<{ smsSid: string | null; webhook: "skipped" | "sent" | "failed" }>;
};

export function createKitchenNotifier(env: Env, sms: SmsSender): KitchenNotifier {
  return {
    async notify(ticket: KitchenTicket) {
      let webhook: "skipped" | "sent" | "failed" = "skipped";
      let smsSid: string | null = null;
      if (env.kitchenWebhookUrl) {
        try {
          const response = await fetch(env.kitchenWebhookUrl, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(ticket),
          });
          webhook = response.ok ? "sent" : "failed";
        } catch {
          webhook = "failed";
        }
      }
      if (env.kitchenSmsNumber && sms.configured) {
        const sent = await sms.send(env.kitchenSmsNumber, ticketText(ticket));
        smsSid = sent.sid;
      }
      return { smsSid, webhook };
    },
  };
}

export function ticketText(ticket: KitchenTicket): string {
  const items = ticket.lines
    .map((line) => {
      const size = line.size ? `${line.size} ` : "";
      const mods = line.modifiers.map((modifier) => modifier.name).join(", ");
      return `${line.quantity} ${size}${line.name}${mods ? ` (${mods})` : ""}`;
    })
    .join("; ");
  return `${ticket.code} ${ticket.service}: ${items}. Total $${(ticket.totalCents / 100).toFixed(2)}.`;
}
