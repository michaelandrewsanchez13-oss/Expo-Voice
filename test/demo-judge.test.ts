import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";
import { SessionRegistry } from "../src/registry.js";
import { createApp } from "../src/server.js";
import { recordingSender } from "../src/sms.js";
import { Store } from "../src/store.js";
import { ServiceDesk } from "../src/pass/service.js";
import { loadDemoState, saveDemoState } from "../src/demo/state.js";
import { NOW, restaurant } from "./helpers.js";

const TOKEN = "test-dashboard-token";
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

async function boot(store = Store.memory()) {
  const env = loadEnv({ DASHBOARD_TOKEN: TOKEN, SKIP_TWILIO_SIGNATURE: "true", PORT: "0" });
  const app = createApp({ env, restaurant: restaurant(), store, sms: recordingSender(), model: null, registry: new SessionRegistry(), now: () => NOW });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  closers.push(() => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }));
  const address = server.address();
  const url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  return { app, url, desk: app.get("desk") as ServiceDesk };
}

const authed = { headers: { "x-expo-token": TOKEN, "content-type": "application/json" } };
const post = (url: string, body: unknown = {}, auth = true) =>
  fetch(url, { method: "POST", headers: auth ? authed.headers : { "content-type": "application/json" }, body: JSON.stringify(body) });

const TABLE_4 = {
  guid: "t4",
  source: "Toast simulator",
  diningOption: "DINE_IN",
  table: { name: "4" },
  checks: [{ selections: [{ item: { guid: "gyoza" }, quantity: 1 }, { item: { guid: "wagyu" }, quantity: 2 }] }],
};

describe("demo and judge views", () => {
  it("protects /demo and POST /api/demo/reset with DASHBOARD_TOKEN", async () => {
    const { url } = await boot();
    expect((await fetch(`${url}/demo`)).status).toBe(401);
    expect((await fetch(`${url}/demo`, { headers: { "x-expo-token": TOKEN } })).status).toBe(200);
    expect((await post(`${url}/api/demo/reset`, {}, false)).status).toBe(401);
  });

  it("serves /demo with push-to-talk, reset, the live number, and no Host Desk link", async () => {
    const { url } = await boot();
    const html = await (await fetch(`${url}/demo`, { headers: { "x-expo-token": TOKEN } })).text();
    expect(html).toContain("+1 (442) 291-7537");
    expect(html).toContain("Push to talk");
    expect(html).toContain("Reset Demo");
    expect(html).toContain("/api/demo/reset");
    expect(html).not.toMatch(/href="\/(\?|")/);
  });

  it("removes the Host Desk link from /pass", async () => {
    const { url } = await boot();
    const html = await (await fetch(`${url}/pass`, { headers: { "x-expo-token": TOKEN } })).text();
    expect(html).not.toMatch(/href="\/(\?|")/);
    expect(html).not.toContain(">Desk<");
  });

  it("resets simulated tickets and holds", async () => {
    const { url } = await boot();
    await post(`${url}/api/pos/orders`, TABLE_4);
    await post(`${url}/api/pass/hold`, { table: "4", text: "Hold table 4, still on apps." });
    const before = (await (await fetch(`${url}/api/judge/state`)).json()) as { pass: { open: number } };
    expect(before.pass.open).toBeGreaterThan(0);
    const reset = await post(`${url}/api/demo/reset`);
    expect(reset.status).toBe(200);
    const after = (await (await fetch(`${url}/api/judge/state`)).json()) as { pass: { open: number; tickets: Array<{ held: boolean }> } };
    expect(after.pass.open).toBe(0);
    expect(after.pass.tickets).toEqual([]);
  });

  it("opens /judge publicly, read-only, without caller phone numbers or Host Desk data", async () => {
    const store = Store.memory();
    store.addReservation({
      id: "res_pii",
      code: "CB-PII1",
      restaurantId: "charcoal-bar",
      date: "2026-12-24",
      time: "19:00",
      partySize: 2,
      name: "Private Guest Name",
      phone: "+17605550148",
      notes: "",
      callSid: "seed",
      createdAt: NOW.toISOString(),
      status: "confirmed",
    });
    const { url } = await boot(store);
    await post(`${url}/api/pos/orders`, TABLE_4);
    const page = await fetch(`${url}/judge`);
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(html).toContain("Call Elena live: +1 (442) 291-7537");
    expect(html).not.toMatch(/<button/i);
    expect(html).not.toMatch(/href="\/(\?|")/);
    expect(html).not.toContain("/api/calls/recent");

    const state = await fetch(`${url}/api/judge/state`);
    const body = await state.text();
    expect(state.status).toBe(200);
    expect(body).toContain("wagyu");
    for (const leak of ["Private Guest Name", "7605550148", "760-555-0148", "+17605550148", "CB-PII1", "reservations"]) {
      expect(body).not.toContain(leak);
      expect(html).not.toContain(leak);
    }
    const stream = await fetch(`${url}/api/judge/stream`); expect(stream.status).toBe(200); await stream.body?.cancel();
  });

  it("keeps host, kitchen, and admin endpoints locked without the token", async () => {
    const { url } = await boot();
    for (const route of ["/", "/pass", "/demo", "/earpiece", "/kitchen", "/pos", "/api/calls/recent", "/pass/stream", "/api/earpiece/state"]) {
      expect((await fetch(`${url}${route}`)).status, route).toBe(401);
    }
    for (const route of ["/api/pos/orders", "/api/pass/hold", "/api/kitchen/command", "/api/demo/service", "/api/earpiece/hear"]) {
      expect((await post(`${url}${route}`, {}, false)).status, route).toBe(401);
    }
  });

  it("persists demo tickets and the reset state to DATA_DIR", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "expo-demo-"));
    const file = path.join(dir, "demo-state.json");
    try {
      const desk = new ServiceDesk();
      desk.pass.accept({ externalId: "x", source: "pos", table: "4", items: [{ itemId: "gyoza", quantity: 1, mods: [], allergy: null }] });
      desk.kitchen.heldTables.add("12");
      expect(saveDemoState(desk, {}, file)).toBe(true);

      const restored = new ServiceDesk();
      expect(loadDemoState(restored, file)).toBe(true);
      expect(restored.pass.snapshot().open).toBe(1);
      expect(restored.kitchen.heldTables.has("12")).toBe(true);
      expect(restored.kitchen.plates.length).toBe(desk.kitchen.plates.length);

      desk.reset();
      saveDemoState(desk, { reset: true }, file);
      const afterReset = new ServiceDesk();
      loadDemoState(afterReset, file);
      expect(afterReset.pass.snapshot().open).toBe(0);
      expect(afterReset.kitchen.heldTables.size).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("accepts the /demo takeout payload without a table and labels it Takeout", async () => {
    const { url } = await boot();
    await post(`${url}/api/demo/reset`);
    const html = await (await fetch(`${url}/demo`, { headers: { "x-expo-token": TOKEN } })).text();
    expect(html).toContain('diningOption: "TAKEOUT", table: { name: "pickup" }');
    const res = await post(`${url}/api/pos/orders`, {
      guid: "demo-takeout",
      source: "Toast simulator",
      diningOption: "TAKEOUT",
      checks: [{ selections: [{ item: { guid: "cucumber" }, quantity: 1, specialRequest: "sesame allergy" }, { item: { guid: "karaage" }, quantity: 1 }] }],
    });
    expect(res.status).toBe(200);
    const state = (await (await fetch(`${url}/api/judge/state`)).json()) as { pass: { tickets: Array<{ source: string; table: string; allergyGate: string | null }> } };
    expect(state.pass.tickets).toHaveLength(1);
    expect(state.pass.tickets[0].source).toBe("takeout");
    expect(state.pass.tickets[0].allergyGate).toBe("Waiting on station receipt");
    await post(`${url}/api/earpiece/hear`, { role: "cold", text: "Oído" });
    const verify = (await (await post(`${url}/api/kitchen/command`, { text: "Verify allergy pickup" })).json()) as { ok: boolean };
    expect(verify.ok).toBe(true);
    const after = (await (await fetch(`${url}/api/judge/state`)).json()) as { pass: { tickets: Array<{ allergyGate: string | null }> } };
    expect(after.pass.tickets[0].allergyGate).toBe("Chef verified");
    for (const path of ["/judge", "/demo", "/pass"]) {
      const page = await (await fetch(`${url}${path}`, { headers: { "x-expo-token": TOKEN } })).text();
      expect(page, path).toContain('ticket.source === "takeout" || String(ticket.table).toLowerCase() === "pickup"');
    }
  });

  it("does not duplicate an already-open dine-in table from the POS simulator", async () => {
    const { url } = await boot();
    await post(`${url}/api/demo/reset`);
    expect((await post(`${url}/api/pos/orders`, TABLE_4)).status).toBe(200);
    const dup = (await (await post(`${url}/api/pos/orders`, TABLE_4)).json()) as { duplicate?: boolean };
    expect(dup.duplicate).toBe(true);
    const state = (await (await fetch(`${url}/api/judge/state`)).json()) as { pass: { tickets: Array<{ table: string }> } };
    expect(state.pass.tickets.filter((t) => t.table === "4")).toHaveLength(1);
  });
});
