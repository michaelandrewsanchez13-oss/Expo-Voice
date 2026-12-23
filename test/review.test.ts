import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";
import { loadRestaurant } from "../src/restaurant.js";
import { SessionRegistry } from "../src/registry.js";
import { Store } from "../src/store.js";
import { createApp } from "../src/server.js";
import { CallRecorder } from "../src/review/store.js";
import { gradeTurn, parseLogCalls } from "../src/review/grader.js";

const turn = (heard: string, replied: string, extra: Record<string, unknown> = {}) => ({
  turn: 1,
  heard,
  replied,
  ms: 800,
  tools: [],
  provider: "gemini",
  ...extra,
});

describe("call recorder", () => {
  it("keeps only the last N calls, newest first, and summarizes timing and fallbacks", () => {
    const rec = new CallRecorder(3);
    for (const tag of ["CA000001", "CA000002", "CA000003", "CA000004"]) {
      rec.start(tag);
      rec.turn(tag, turn("hi", "hello", { ms: 1000 }));
      rec.turn(tag, turn("menu", "sure", { ms: 3000, fallback: tag === "CA000004" }));
      rec.end(tag);
    }
    const recent = rec.recent();
    expect(recent.map((c) => c.callTag)).toEqual(["CA000004", "CA000003", "CA000002"]);
    expect(recent[0].avgMs).toBe(2000);
    expect(recent[0].maxMs).toBe(3000);
    expect(recent[0].fallbackTurns).toBe(1);
    expect(recent[0].endedAt).toBeTruthy();
  });
});

describe("GET /api/calls/recent", () => {
  it("returns 401 without the dashboard token and 200 with it", async () => {
    const env = loadEnv({ DASHBOARD_TOKEN: "review-test-token", SKIP_TWILIO_SIGNATURE: "true" });
    const app = createApp({
      env,
      restaurant: loadRestaurant("restaurants/charcoal-service.yaml"),
      store: Store.memory(),
      sms: null as never,
      model: null,
      registry: new SessionRegistry(),
    } as never);
    const server: Server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const noToken = await fetch(`http://127.0.0.1:${port}/api/calls/recent`);
      expect(noToken.status).toBe(401);
      const withToken = await fetch(`http://127.0.0.1:${port}/api/calls/recent`, { headers: { "x-expo-token": "review-test-token" } });
      expect(withToken.status).toBe(200);
      const body = (await withToken.json()) as { calls: unknown[] };
      expect(Array.isArray(body.calls)).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("log parser", () => {
  it("reads CALL_END summaries and groups loose TURN lines by call tag", () => {
    const log = [
      'Dec 23 TURN {"call":"CAAAAAAA","turn":1,"heard":"hours?","replied":"Until 9:30.","ms":700,"tools":[],"provider":"gemini","streamed":true,"queued":false}',
      'Dec 23 CALL_END {"callTag":"CABBBBBB","startedAt":"2026-12-23T22:00:00.000Z","endedAt":"2026-12-23T22:01:00.000Z","turns":[{"turn":1,"heard":"karaage","replied":"One karaage.","ms":900,"tools":["submit_order"]}],"avgMs":900,"maxMs":900,"fallbackTurns":0}',
      "Dec 23 ConversationRelay closed {",
    ].join("\n");
    const calls = parseLogCalls(log);
    expect(calls.map((c) => c.callTag).sort()).toEqual(["CAAAAAAA", "CABBBBBB"]);
    const loose = calls.find((c) => c.callTag === "CAAAAAAA")!;
    expect(loose.turns[0].replied).toBe("Until 9:30.");
    expect(loose.avgMs).toBe(700);
  });
});

describe("deterministic rule checks", () => {
  const kinds = (heard: string, replied: string, extra: Record<string, unknown> = {}) =>
    gradeTurn("CAT", turn(heard, replied, extra)).map((f) => f.kind);

  it("flags upsells and closing offers", () => {
    expect(kinds("one karaage", "Would you like to add anything else?")).toContain("upsell");
    expect(kinds("thanks", "Is there anything else I can help you with today?")).toContain("upsell");
  });
  it("flags asking permission to send to the kitchen", () => {
    expect(kinds("yes", "Shall I send this to the kitchen?")).toContain("kitchen_permission");
    expect(kinds("yes", "Should I place that?")).toContain("kitchen_permission");
  });
  it("flags custom pickup time questions", () => {
    expect(kinds("takeout", "What time would you like to pick up your order?")).toContain("pickup_time_offer");
  });
  it("flags Japanese skewer terms only when the caller did not say them", () => {
    expect(kinds("one chicken skewer", "One tsukune, nine dollars.")).toContain("japanese_skewer_term");
    expect(kinds("one tsukune", "One tsukune, the chicken meatball skewer.")).not.toContain("japanese_skewer_term");
  });
  it("flags slow turns and fallbacks", () => {
    expect(kinds("hi", "hello", { ms: 2600 })).toContain("slow_turn");
    expect(kinds("hi", "hello", { ms: 2400 })).not.toContain("slow_turn");
    expect(kinds("hi", "hello", { fallback: true })).toContain("fallback");
    expect(kinds("hi", "hello", { provider: "local" })).toContain("fallback");
  });
  it("ignores filler notices", () => {
    expect(gradeTurn("CAT", turn("hello?", "", { ignoredFiller: true, ms: 0 }))).toEqual([]);
  });
});
