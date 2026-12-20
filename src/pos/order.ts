export type OrderSource = "phone" | "pos" | "walk-in" | "takeout";

export type CanonicalItem = {
  itemId: string;
  quantity: number;
  mods: string[];
  allergy: string | null;
};

/** The shape every register, including the Toast simulator, is translated into. */
export type CanonicalOrder = {
  externalId: string;
  source: OrderSource;
  table: string;
  pickup?: string;
  items: CanonicalItem[];
};

export interface PosAdapter {
  readonly name: string;
  parse(body: unknown): CanonicalOrder;
}
