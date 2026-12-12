export type OrderSource = "phone" | "pos" | "walk-in";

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
  items: CanonicalItem[];
};

export interface PosAdapter {
  readonly name: string;
  parse(body: unknown): CanonicalOrder;
}
