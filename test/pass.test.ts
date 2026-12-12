import { describe, expect, it } from "vitest";
import type { Express } from "express";
import { CallSession } from "../src/agent/session.js";
import { playServiceRush } from "../src/demo/rush.js";
import { loadEnv } from "../src/env.js";
import { ServiceDesk } from "../src/pass/service.js";
import { toastAdapter } from "../src/pos/toastAdapter.js";
import { SessionRegistry } from "../src/registry.js";
import { loadRestaurant } from "../src/restaurant.js";
import { createApp } from "../src/server.js";
import { recordingSender } from "../src/sms.js";
import { Store } from "../src/store.js";

describe("live pass", () => {
  it("reads a Toast-style order without calling Toast", () => {
    const order = toastAdapter.parse({
      guid: "abc",
      source: "Toast simulator",
      diningOption: "DINE_IN",
      table: { name: "12" },
      checks: [
        {
          selections: [
            { item: { guid: "wagyu" }, quantity: 2, modifiers: [{ displayName: "extra tare" }] },
            { item: { guid: "cucumber" }, quantity: 1, specialRequest: "sesame allergy" },
          ],
        },
      ],
    });
    expect(order.source).toBe("pos");
    expect(order.table).toBe("12");
    expect(order.items[0]).toMatchObject({ itemId: "wagyu", quantity: 2, mods: ["extra tare"] });
    expect(order.items[1]?.allergy).toBe("sesame");
  });

  it("puts Elena's phone order and a POS order on the same board", async () => {
    const desk = new ServiceDesk();
    const session = new CallSession({
      restaurant: loadRestaurant("restaurants/charcoal-service.yaml"),
      store: Store.memory(),
      expo: desk.intake,
      now: new Date("2026-12-18T19:05:00-08:00"),
      source: "phone",
    });
    await session.say("Table 8. Two wagyu and a smashed cucumber. Sesame allergy.");
    await session.say("That's it.");
    await session.say("No.");
    const yes = await session.say("Yes.");
    expect(yes.text).toMatch(/pass/);
    desk.acceptPos(
      toastAdapter.parse({
        guid: "pos-4",
        diningOption: "DINE_IN",
        table: { name: "4" },
        checks: [{ selections: [{ item: { guid: "karaage" }, quantity: 1 }] }],
      }),
    );
    const board = desk.pass.snapshot();
    const phone = board.tickets.find((ticket) => ticket.table === "8");
    const pos = board.tickets.find((ticket) => ticket.table === "4");
    expect(phone?.source).toBe("phone");
    expect(pos?.source).toBe("pos");
    const cucumber = phone?.items.find((item) => item.name === "cucumber");
    expect(cucumber?.allergy).toBe("sesame");
    expect(cucumber?.status).toBe("queued");
    expect(cucumber?.cook).toBe("Priya");
    expect(phone?.holding).toMatch(/Priya on cold/);
    expect(phone?.items.filter((item) => item.name === "wagyu")).toHaveLength(2);
    expect(pos?.items[0]?.station).toBe("fry");
  });

  it("plays the dinner rush onto the pass", async () => {
    const desk = new ServiceDesk();
    const result = await playServiceRush(desk);
    expect(result.snapshot.tickets.length).toBeGreaterThan(1);
    expect(result.snapshot.tickets.some((ticket) => ticket.source === "phone")).toBe(true);
    expect(result.snapshot.tickets.some((ticket) => ticket.source === "pos")).toBe(true);
    expect(result.snapshot.tickets.some((ticket) => ticket.source === "walk-in")).toBe(true);
    expect(result.transcript.some((line) => line.startsWith("Elena:"))).toBe(true);
  });
});

describe("pass page", () => {
  it("stays locked when a dashboard token is set", async () => {
    const env = loadEnv({ ...process.env, DASHBOARD_TOKEN: "desk-secret", RESTAURANT_CONFIG: "restaurants/mesa-verde.yaml" });
    const app = createApp({
      env,
      restaurant: loadRestaurant(env.restaurantConfig),
      store: Store.memory(),
      sms: recordingSender(),
      model: null,
      registry: new SessionRegistry(),
    });
    const server = await listen(app);
    const locked = await fetch(`${server.url}/pass`);
    expect(locked.status).toBe(401);
    const open = await fetch(`${server.url}/pass?token=desk-secret`);
    expect(open.status).toBe(200);
    expect(await open.text()).toContain("live pass");
    await server.close();
  });
});

function listen(app: Express): Promise<{ url: string; close: () => Promise<void> }> {
  const server = app.listen(0, "127.0.0.1");
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.once("listening", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((done, fail) => server.close((error) => (error ? fail(error) : done()))),
      });
    });
  });
}
