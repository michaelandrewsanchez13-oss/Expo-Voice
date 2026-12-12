import os from "node:os";
import path from "node:path";
import { CallSession } from "../agent/session.js";
import { loadRestaurant } from "../restaurant.js";
import { Store } from "../store.js";
import type { ServiceDesk } from "../pass/service.js";
import { toastAdapter } from "../pos/toastAdapter.js";

/** A short dinner rush for the pass screen. No Twilio. Elena is the built-in host. */
export async function playServiceRush(desk: ServiceDesk) {
  desk.reset();
  const restaurant = loadRestaurant("restaurants/charcoal-service.yaml");
  const store = new Store(path.join(os.tmpdir(), "expo-service-demo.json"));
  const session = new CallSession({
    restaurant,
    store,
    expo: desk.intake,
    now: new Date("2026-12-18T19:05:00-08:00"),
    source: "phone",
    from: "+17605550148",
  });
  const turns = [
    "Table 8. Two wagyu and a smashed cucumber. Sesame allergy.",
    "That's it.",
    "No.",
    "Yes.",
  ];
  const transcript: string[] = [];
  for (const turn of turns) {
    const said = await session.say(turn);
    transcript.push(`Caller: ${turn}`);
    transcript.push(`Elena: ${said.text}`);
  }
  desk.acceptPos(
    toastAdapter.parse({
      guid: "sim-4",
      source: "Toast simulator",
      diningOption: "DINE_IN",
      table: { name: "4" },
      checks: [{ selections: [{ item: { guid: "karaage" }, quantity: 1 }, { item: { guid: "edamame" }, quantity: 1 }] }],
    }),
  );
  desk.acceptPos(
    toastAdapter.parse({
      guid: "sim-12",
      source: "Toast simulator",
      diningOption: "DINE_IN",
      table: { name: "12" },
      checks: [{ selections: [{ item: { guid: "shio-ramen" }, quantity: 1 }, { item: { guid: "gyoza" }, quantity: 1, modifiers: [{ displayName: "no onion" }] }] }],
    }),
  );
  desk.acceptPos({
    externalId: "walk-15",
    source: "walk-in",
    table: "15",
    items: [
      { itemId: "shishito", quantity: 2, mods: [], allergy: null },
      { itemId: "tuna-crudo", quantity: 1, mods: [], allergy: "fish" },
    ],
  });
  desk.hear("cold", "heard");
  desk.hear("konro", "heard");
  desk.hear("fry", "heard");
  desk.hear("wok", "heard");
  desk.advance(80);
  session.finish();
  return { transcript, snapshot: desk.pass.snapshot() };
}
