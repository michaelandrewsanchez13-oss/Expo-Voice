import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Restaurant } from "../restaurant.js";
import type { Store } from "../store.js";
import type { KitchenTicket, Outcome } from "../types.js";
import type { KitchenNotifier } from "./kitchen.js";
import { catalogFrom, cents, priceOrder, type Line, type ServiceMode } from "./model.js";
import type { CanonicalOrder } from "../pos/order.js";

type SubmitContext = {
  restaurant: Restaurant;
  store: Store;
  now: Date;
  callSid: string;
  setOrderId: (id: string) => void;
  setOutcome: (outcome: Outcome) => void;
  kitchen: KitchenNotifier | null;
  expo?: { accept(order: CanonicalOrder): void } | null;
};

export const TAKEOUT_PICKUP = "in 15 to 30 minutes";

const lineSchema = z.object({
  itemId: z.string().min(1),
  quantity: z.number().int().positive().max(20),
  size: z.string().nullable().optional(),
  modifiers: z.array(z.object({ id: z.string(), count: z.number().int().positive().max(10) })).default([]),
});

const orderSchema = z.object({
  service: z.enum(["takeout", "drive-thru"]),
  customerName: z.string().optional(),
  callerConfirmed: z.boolean().optional(),
  table: z.string().optional(),
  allergy: z.string().optional(),
  pickup: z.string().optional(),
  lines: z.array(lineSchema).min(1),
});

export async function submitOrder(raw: unknown, ctx: SubmitContext): Promise<Record<string, unknown>> {
  const catalog = catalogFrom(ctx.restaurant);
  if (!catalog) return { ok: false, error: "ordering_disabled", message: "This restaurant does not take counter orders on the phone." };
  const parsed = orderSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "invalid_arguments", message: parsed.error.issues.map((issue) => issue.message).join(" ") };
  if (parsed.data.customerName !== undefined) {
    const cleaned = parsed.data.customerName.trim();
    if (!cleaned || /^(unknown|none|n\/a|caller|guest|customer)$/i.test(cleaned)) {
      return { ok: false, error: "missing_name", message: "Ask for the caller's name before submitting the takeout order." };
    }
  }
  const lines: Line[] = [];
  for (const line of parsed.data.lines) {
    if (!catalog.byId.has(line.itemId)) return { ok: false, error: "unknown_item", message: `Unknown item ${line.itemId}` };
    const modifiers: Record<string, number> = {};
    for (const modifier of line.modifiers) {
      if (!catalog.byMod.has(modifier.id)) return { ok: false, error: "unknown_modifier", message: `Unknown modifier ${modifier.id}` };
      modifiers[modifier.id] = modifier.count;
    }
    lines.push({ itemId: line.itemId, quantity: line.quantity, size: line.size ?? null, modifiers });
  }
  const priced = priceOrder(lines, catalog, parsed.data.service as ServiceMode);
  const ticket: KitchenTicket = {
    id: `ord_${randomBytes(4).toString("hex")}`,
    code: makeCode(ctx.restaurant.name),
    restaurantId: ctx.restaurant.id,
    callSid: ctx.callSid,
    service: priced.service,
    lines: priced.lines,
    subtotalCents: priced.subtotalCents,
    taxCents: priced.taxCents,
    totalCents: priced.totalCents,
    createdAt: ctx.now.toISOString(),
    smsSid: null,
    webhook: "skipped",
  };
  if (ctx.kitchen) {
    try {
      const sent = await ctx.kitchen.notify(ticket);
      ticket.smsSid = sent.smsSid;
      ticket.webhook = sent.webhook;
    } catch {
      ticket.webhook = "failed";
    }
  }
  ctx.store.addOrder(ticket);
  ctx.setOrderId(ticket.id);
  ctx.setOutcome("order");
  const dining = ctx.restaurant.ordering?.mode === "dining";
  ctx.expo?.accept({
    externalId: ticket.id,
    source: dining ? "phone" : parsed.data.service === "takeout" ? "takeout" : "phone",
    table: parsed.data.table?.trim() || (dining ? "phone" : parsed.data.service === "takeout" ? "pickup" : "phone"),
    pickup: parsed.data.service === "takeout" && !dining ? TAKEOUT_PICKUP : parsed.data.pickup,
    items: lines.map((line) => ({
      itemId: line.itemId,
      quantity: line.quantity,
      mods: Object.entries(line.modifiers)
        .filter(([, count]) => count > 0)
        .map(([id]) => id.replaceAll("-", " ")),
      allergy: parsed.data.allergy ?? null,
    })),
  });
  return {
    ok: true,
    orderId: ticket.id,
    code: ticket.code,
    totalCents: ticket.totalCents,
    total: (ticket.totalCents / 100).toFixed(2),
    service: ticket.service,
    smsSent: Boolean(ticket.smsSid),
    webhook: ticket.webhook,
  };
}

function makeCode(name: string): string {
  const initials = name
    .split(/\s+/)
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return `${initials}-${randomBytes(2).toString("hex").toUpperCase()}`;
}

export function dollarsToCents(price: number): number {
  return cents(price);
}
