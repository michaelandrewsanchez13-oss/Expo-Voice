import type { CanonicalOrder, PosAdapter } from "./order.js";

/**
 * Toast-like order JSON. This is a simulator shape, not a live Toast webhook.
 * A real Toast integration would implement the same PosAdapter and map their payload here.
 */
export type ToastOrder = {
  guid?: string;
  source?: string;
  diningOption?: string;
  table?: { name?: string; guid?: string };
  checks?: Array<{
    selections?: Array<{
      item?: { guid?: string };
      quantity?: number;
      modifiers?: Array<{ displayName?: string }>;
      specialRequest?: string;
    }>;
  }>;
};

const ALLERGENS = ["sesame", "fish", "gluten", "shellfish", "dairy"];

export const toastAdapter: PosAdapter = {
  name: "toast-simulator",
  parse(body: unknown): CanonicalOrder {
    if (!body || typeof body !== "object") throw new Error("Toast simulator payload must be an object.");
    const order = body as ToastOrder;
    const dining = (order.diningOption ?? "").toUpperCase();
    const takeout = dining === "TAKEOUT" || dining === "PICKUP";
    const table = String(order.table?.name ?? order.table?.guid ?? "").trim() || (takeout ? "pickup" : "");
    if (!table) throw new Error("Toast simulator order needs a table name.");
    const selections = (order.checks ?? []).flatMap((check) => check.selections ?? []);
    if (!selections.length) throw new Error("Toast simulator order has no selections.");
    const source = takeout || table.toLowerCase() === "pickup" ? "takeout" : dining === "WALK_IN" || dining === "BAR" ? "walk-in" : "pos";
    return {
      externalId: String(order.guid ?? `toast_${table}`),
      source,
      table,
      items: selections.map((selection) => {
        const itemId = String(selection.item?.guid ?? "").trim();
        if (!itemId) throw new Error("A Toast selection is missing item.guid.");
        const note = selection.specialRequest ?? "";
        const allergy = ALLERGENS.find((name) => note.toLowerCase().includes(name)) ?? null;
        return {
          itemId,
          quantity: Math.max(1, Math.min(20, Number(selection.quantity ?? 1))),
          mods: (selection.modifiers ?? []).map((modifier) => modifier.displayName ?? "").filter(Boolean),
          allergy,
        };
      }),
    };
  },
};
