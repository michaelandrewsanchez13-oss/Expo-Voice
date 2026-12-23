import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import WebSocket from "ws";
import { loadEnv } from "../src/env.js";
import { loadRestaurant } from "../src/restaurant.js";
import { SessionRegistry } from "../src/registry.js";
import { Store } from "../src/store.js";
import type { EarpieceHub } from "../src/earpiece/hub.js";
import { attachEarpiece } from "../src/earpiece/relay.js";
import { attachRelay } from "../src/voice/relay.js";
import { validSocket } from "../src/voice/signature.js";

function twilioSig(token: string, url: string): string {
  return createHmac("sha1", token).update(url).digest("base64");
}

describe("ConversationRelay upgrade routing & signature validation", () => {
  it("handles /voice/relay setup and prompt when /earpiece/relay is mounted on the same HTTP server", async () => {
    const env = loadEnv({ SKIP_TWILIO_SIGNATURE: "true", STORE_PATH: "" });
    const restaurant = loadRestaurant("restaurants/charcoal-service.yaml");
    expect(restaurant.greeting).toBe("Charcoal Bar, Palm Desert, this is Elena speaking, how may I help you?");

    const store = new Store();
    const registry = new SessionRegistry();
    const earpiece = {} as EarpieceHub;
    const server = createServer();

    attachRelay(server, { env, restaurant, store, model: null, registry });
    attachEarpiece(server, earpiece, env);

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    try {
      const reply = await new Promise<string>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/voice/relay`);
        const timer = setTimeout(() => reject(new Error("Timed out waiting for relay reply")), 5000);
        let collected = "";
        ws.on("open", () => {
          ws.send(JSON.stringify({ type: "setup", callSid: "CA_TEST_RELAY_1", from: "+15550001111" }));
          ws.send(JSON.stringify({ type: "prompt", voicePrompt: "What are your hours?", lang: "en-US", last: true }));
        });
        ws.on("message", (raw) => {
          const msg = JSON.parse(String(raw)) as { type?: string; token?: string; last?: boolean };
          if (msg.type === "text") {
            collected += msg.token ?? "";
            if (msg.last) {
              clearTimeout(timer);
              ws.close();
              resolve(collected);
            }
          }
        });
        ws.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      expect(reply.length).toBeGreaterThan(5);
      expect(store.snapshot().calls.some((c) => c.callSid === "CA_TEST_RELAY_1")).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("validSocket accepts wss:// or https:// Twilio signatures and trims trailing slash", () => {
    const token = "test-auth-token";
    const env = loadEnv({
      SKIP_TWILIO_SIGNATURE: "false",
      TWILIO_AUTH_TOKEN: token,
      PUBLIC_BASE_URL: "https://example.onrender.com/",
    });
    const makeReq = (sig?: string): IncomingMessage =>
      ({
        url: "/voice/relay",
        headers: {
          host: "example.onrender.com",
          ...(sig ? { "x-twilio-signature": sig } : {}),
        },
      }) as IncomingMessage;

    expect(validSocket(makeReq(twilioSig(token, "wss://example.onrender.com/voice/relay")), env)).toBe(true);
    expect(validSocket(makeReq(twilioSig(token, "https://example.onrender.com/voice/relay")), env)).toBe(true);
    expect(validSocket(makeReq("bad-signature"), env)).toBe(false);
    expect(validSocket(makeReq(undefined), env)).toBe(false);
  });
});
