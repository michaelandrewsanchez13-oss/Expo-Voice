import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import WebSocket from "ws";
import { loadEnv } from "../src/env.js";
import { loadRestaurant } from "../src/restaurant.js";
import { SessionRegistry } from "../src/registry.js";
import { Store } from "../src/store.js";
import type { ToolModel } from "../src/agent/llm.js";
import { attachRelay, isFiller } from "../src/voice/relay.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("relay prompt serialization", () => {
  it("recognizes short filler prompts", () => {
    expect(isFiller("hello?")).toBe(true);
    expect(isFiller("Yeah.")).toBe(true);
    expect(isFiller("Can I get karaage?")).toBe(false);
  });

  it("does not let a short prompt cancel a reply that is still being prepared, and answers a queued follow-up", async () => {
    const env = loadEnv({ SKIP_TWILIO_SIGNATURE: "true" });
    const restaurant = loadRestaurant("restaurants/charcoal-service.yaml");
    const seen: string[] = [];
    const model: ToolModel = {
      provider: "gemini",
      seedGreeting() {},
      noteInterrupt() {},
      async run(args) {
        seen.push(args.userText);
        await sleep(300);
        return { text: `Reply to: ${args.userText}`, streamed: false, toolTrace: [] };
      },
    };
    const server = createServer();
    attachRelay(server, { env, restaurant, store: new Store(), model, registry: new SessionRegistry() });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const replies: string[] = [];
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/voice/relay`);
      await new Promise((resolve) => ws.on("open", resolve));
      let current = "";
      ws.on("message", (raw) => {
        const m = JSON.parse(String(raw)) as { type?: string; token?: string; last?: boolean };
        if (m.type !== "text") return;
        current += m.token ?? "";
        if (m.last) {
          replies.push(current);
          current = "";
        }
      });
      ws.send(JSON.stringify({ type: "setup", callSid: "CA_QUEUE", from: "x" }));
      ws.send(JSON.stringify({ type: "prompt", voicePrompt: "I want a table for two", last: true }));
      await sleep(80);
      ws.send(JSON.stringify({ type: "prompt", voicePrompt: "hello?", last: true }));
      await sleep(50);
      ws.send(JSON.stringify({ type: "prompt", voicePrompt: "Tomorrow at seven please", last: true }));
      await sleep(1500);
      ws.close();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    expect(seen).toEqual(["I want a table for two", "Tomorrow at seven please"]);
    expect(replies).toEqual(["Reply to: I want a table for two", "Reply to: Tomorrow at seven please"]);
  });
});
