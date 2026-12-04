import { CallSession } from "../src/agent/session.js";
import { loadRestaurant, type Restaurant } from "../src/restaurant.js";
import { Store } from "../src/store.js";

export const NOW = new Date("2026-12-04T18:00:00.000Z");

export function restaurant(): Restaurant {
  return loadRestaurant("restaurants/mesa-verde.yaml");
}

export function fixture(transferNumber: string | null = null): {
  restaurant: Restaurant;
  store: Store;
  session: CallSession;
} {
  const place = restaurant();
  const store = Store.memory();
  const session = new CallSession({
    restaurant: place,
    store,
    now: NOW,
    transferNumber,
    source: "simulator",
  });
  return { restaurant: place, store, session };
}
