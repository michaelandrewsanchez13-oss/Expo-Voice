import { describe, expect, it } from "vitest";
import { CallSession } from "../src/agent/session.js";
import { generateOrders, heldOutSeed, trainSeed } from "../src/bench/generate.js";
import { runBench } from "../src/bench/run.js";
import { loadRestaurant } from "../src/restaurant.js";
import { Store } from "../src/store.js";
import { NOW } from "./helpers.js";

const burger = () => loadRestaurant("restaurants/burger-stand.yaml");

describe("counter orders", () => {
  it("takes a complex order, applies a mid-order change, and prices the ticket", async () => {
    const { replies, ticket } = await place([
      "uh can I get a double-patty cheeseburger house style and a cheeseburger and a chocolate shake for takeout",
      "no onions on the second one",
      "actually make that two",
      "that's it",
      "no thanks",
      "yes",
    ]);
    expect(replies.filter((reply) => /want fries with that/i.test(reply))).toHaveLength(1);
    expect(replies.some((reply) => /should i place that/i.test(reply))).toBe(true);
    expect(ticket?.service).toBe("takeout");
    expect(
      ticket?.lines.map((line) => {
        const mods = line.modifiers.map((modifier) => modifier.id).join("+");
        return `${line.quantity} ${line.itemId}${mods ? ` ${mods}` : ""}`;
      }),
    ).toEqual(["1 double-cheeseburger house-style", "1 cheeseburger no-onions", "2 chocolate-shake"]);
    expect(ticket?.totalCents).toBe(1760);
    expect(replies.at(-1)).toMatch(new RegExp(ticket?.code ?? "missing"));
  });

  it("builds a three by three lettuce wrap and does not send the ticket before yes", async () => {
    const place = burger();
    const store = Store.memory();
    const session = new CallSession({ restaurant: place, store, now: NOW, source: "simulator" });
    await session.say("can I get a three by three lettuce wrap and a large cola for the drive thru");
    await session.say("that's it");
    const readback = await session.say("no thanks");
    expect(readback.text).toMatch(/should i place that/i);
    expect(store.orders).toHaveLength(0);
    await session.say("yes");
    const ticket = store.orders[0];
    expect(ticket.service).toBe("drive-thru");
    expect(ticket.lines[0].itemId).toBe("double-cheeseburger");
    expect(ticket.lines[0].modifiers.map((modifier) => `${modifier.id}:${modifier.count}`).sort()).toEqual([
      "extra-cheese:1",
      "extra-patty:1",
      "lettuce-wrap:1",
    ]);
    expect(ticket.lines[1]).toMatchObject({ itemId: "cola", size: "large", quantity: 1 });
  });

  it("keeps the built-in host exact on a slice of both seeds", async () => {
    const place = burger();
    for (const [seed, count] of [
      [trainSeed(), 200],
      [heldOutSeed(), 200],
    ] as const) {
      const report = await runBench(generateOrders(place, seed, count), place);
      expect(report.exact).toBe(count);
    }
  });
});

async function place(lines: string[]) {
  const store = Store.memory();
  const session = new CallSession({ restaurant: burger(), store, now: NOW, source: "simulator" });
  const replies: string[] = [];
  for (const line of lines) replies.push((await session.say(line)).text);
  return { replies, ticket: store.orders[0] };
}
