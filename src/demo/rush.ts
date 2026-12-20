import os from "node:os";
import path from "node:path";
import { CallSession } from "../agent/session.js";
import { loadRestaurant } from "../restaurant.js";
import { Store } from "../store.js";
import type { ServiceDesk } from "../pass/service.js";
import { toastAdapter } from "../pos/toastAdapter.js";

/** One coursed dinner service. No Twilio. Elena is the built-in host. */
export async function playServiceRush(desk: ServiceDesk) {
  desk.reset();
  desk.acceptPos(
    toastAdapter.parse({
      guid: "sim-4",
      source: "Toast simulator",
      diningOption: "DINE_IN",
      table: { name: "4" },
      checks: [
        {
          selections: [
            { item: { guid: "gyoza" }, quantity: 1 },
            { item: { guid: "edamame" }, quantity: 1 },
            { item: { guid: "wagyu" }, quantity: 2 },
            { item: { guid: "shio-ramen" }, quantity: 1 },
            { item: { guid: "mochi" }, quantity: 1 },
          ],
        },
      ],
    }),
  );
  desk.acceptPos(
    toastAdapter.parse({
      guid: "sim-12",
      source: "Toast simulator",
      diningOption: "DINE_IN",
      table: { name: "12" },
      checks: [
        {
          selections: [
            { item: { guid: "gyoza" }, quantity: 1, modifiers: [{ displayName: "no onion" }] },
            { item: { guid: "cucumber" }, quantity: 1 },
          ],
        },
      ],
    }),
  );
  desk.advance(20);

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
    "Takeout, pickup at 7:30. One smashed cucumber. Sesame allergy.",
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
  session.finish();
  desk.advance(15);

  const beforeAck = desk.kitchen.plates.find((plate) => plate.tableLabel === "pickup" && plate.allergy === "sesame");
  const heldForAllergy = beforeAck?.status === "queued";
  desk.hear("cold", "oído");
  const afterAck = desk.kitchen.plates.find((plate) => plate.tableLabel === "pickup" && plate.allergy === "sesame");
  const heldAfterAck = afterAck?.status === "queued" && afterAck.acked && !afterAck.chefVerified;
  desk.command("chef", "Verify allergy pickup");
  desk.hear("grill", "heard");
  desk.hear("saute", "heard");
  desk.advance(20);

  desk.clearCourse("4", "app");
  desk.advance(20);

  const held = desk.hold("12", "Hold table 12, still on apps.");

  return {
    transcript,
    snapshot: desk.pass.snapshot(),
    heldForAllergy,
    heldAfterAck,
    holdStations: held,
    logs: {
      grill: desk.earpiece.logs.grill.map((line) => line.text),
      saute: desk.earpiece.logs.saute.map((line) => line.text),
      cold: desk.earpiece.logs.cold.map((line) => line.text),
    },
  };
}
