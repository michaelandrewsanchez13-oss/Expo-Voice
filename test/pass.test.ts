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
            { item: { guid: "gyoza" }, quantity: 2, modifiers: [{ displayName: "no onion" }] },
            { item: { guid: "cucumber" }, quantity: 1, specialRequest: "sesame allergy" },
          ],
        },
      ],
    });
    expect(order.source).toBe("pos");
    expect(order.table).toBe("12");
    expect(order.items[0]).toMatchObject({ itemId: "gyoza", quantity: 2, mods: ["no onion"] });
    expect(order.items[1]?.allergy).toBe("sesame");
  });

  it("holds mains until the table's apps are cleared", () => {
    const desk = new ServiceDesk();
    desk.acceptPos(
      toastAdapter.parse({
        guid: "pos-4",
        diningOption: "DINE_IN",
        table: { name: "4" },
        checks: [
          {
            selections: [
              { item: { guid: "gyoza" }, quantity: 1 },
              { item: { guid: "wagyu" }, quantity: 1 },
            ],
          },
        ],
      }),
    );
    desk.advance(20);
    const board = desk.pass.snapshot();
    const ticket = board.tickets.find((entry) => entry.table === "4");
    expect(ticket?.courses).toMatch(/Apps firing/);
    expect(ticket?.courses).toMatch(/Mains held/);
    expect(ticket?.items.find((item) => item.name === "gyoza")?.status).not.toBe("queued");
    expect(ticket?.items.find((item) => item.name === "wagyu")?.status).toBe("queued");
    desk.clearCourse("4", "app");
    desk.advance(20);
    const next = desk.pass.snapshot().tickets.find((entry) => entry.table === "4");
    expect(next?.items.find((item) => item.name === "wagyu")?.status).not.toBe("queued");
  });

  it("puts Elena's takeout call and a POS check on the same board", async () => {
    const desk = new ServiceDesk();
    const session = new CallSession({
      restaurant: loadRestaurant("restaurants/charcoal-service.yaml"),
      store: Store.memory(),
      expo: desk.intake,
      now: new Date("2026-12-18T19:05:00-08:00"),
      source: "phone",
    });
    await session.say("Takeout, pickup at 7:30. One smashed cucumber. Sesame allergy.");
    await session.say("That's it.");
    await session.say("No.");
    const yes = await session.say("Yes.");
    expect(yes.text).toMatch(/line/);
    expect(yes.text).toMatch(/7:30/);
    desk.acceptPos(
      toastAdapter.parse({
        guid: "pos-12",
        diningOption: "DINE_IN",
        table: { name: "12" },
        checks: [{ selections: [{ item: { guid: "gyoza" }, quantity: 1 }] }],
      }),
    );
    const board = desk.pass.snapshot();
    const takeout = board.tickets.find((ticket) => ticket.source === "takeout");
    const pos = board.tickets.find((ticket) => ticket.table === "12");
    expect(takeout?.pickup).toMatch(/7:30/);
    expect(pos?.source).toBe("pos");
    const cucumber = takeout?.items.find((item) => item.name === "cucumber");
    expect(cucumber?.allergy).toBe("sesame");
    expect(cucumber?.status).toBe("queued");
    expect(cucumber?.cook).toBe("Priya");
    expect(cucumber?.station).toBe("cold");
    expect(pos?.items[0]?.station).toBe("saute");
  });

  it("plays the coursed dinner rush onto the pass", async () => {
    const desk = new ServiceDesk();
    const result = await playServiceRush(desk);
    expect(result.snapshot.tickets.length).toBeGreaterThan(1);
    expect(result.snapshot.tickets.some((ticket) => ticket.source === "takeout" && ticket.pickup)).toBe(true);
    expect(result.snapshot.tickets.some((ticket) => ticket.source === "pos")).toBe(true);
    expect(result.transcript.some((line) => line.startsWith("Elena:"))).toBe(true);
    expect(result.heldForAllergy).toBe(true);
    expect(result.heldAfterAck).toBe(true);
    expect(result.holdStations.sort()).toEqual(["cold", "saute"]);
    expect(result.logs.grill.some((line) => /Fire table 4:.*wagyu/i.test(line))).toBe(true);
    expect(result.logs.saute.some((line) => /Fire table/i.test(line))).toBe(true);
    expect(result.logs.cold.some((line) => /ALERGIA/i.test(line))).toBe(true);
    expect(result.logs.cold.some((line) => /Espera mesa 12/i.test(line))).toBe(true);
    expect(result.logs.grill.some((line) => /Hold table 12|Espera mesa 12/i.test(line))).toBe(false);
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
