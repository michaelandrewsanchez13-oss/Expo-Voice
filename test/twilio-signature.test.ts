import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { IncomingMessage } from "node:http";
import { loadEnv } from "../src/env.js";
import { SessionRegistry } from "../src/registry.js";
import { createApp } from "../src/server.js";
import { recordingSender } from "../src/sms.js";
import { Store } from "../src/store.js";
import { attachRelay } from "../src/voice/relay.js";
import { computeTwilioSignature, validSocket } from "../src/voice/signature.js";
import { buildHints, HINTS_MAX_CHARS, HINTS_MAX_ITEMS } from "../src/voice/hints.js";
import { buildConversationRelayTwiml } from "../src/voice/twiml.js";
import { loadRestaurant } from "../src/restaurant.js";
import { restaurant } from "./helpers.js";

const TOKEN = "unit-test-auth-token";
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

async function boot(extra: Record<string, string> = {}) {
  const env = loadEnv({ TWILIO_AUTH_TOKEN: TOKEN, SKIP_TWILIO_SIGNATURE: "false", PORT: "0", RESTAURANT_CONFIG: "restaurants/charcoal-service.yaml", ...extra });
  const app = createApp({ env, restaurant: restaurant(), store: Store.memory(), sms: recordingSender(), model: null, registry: new SessionRegistry() });
  const server = http.createServer(app);
  attachRelay(server, { env, restaurant: restaurant(), store: Store.memory(), model: null, registry: new SessionRegistry() } as never);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  closers.push(() => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return { port, url: `http://127.0.0.1:${port}` };
}

function form(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

async function postVoice(url: string, params: Record<string, string>, signature?: string, headers: Record<string, string> = {}) {
  return fetch(`${url}/voice`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(signature ? { "x-twilio-signature": signature } : {}), ...headers },
    body: form(params),
  });
}

function upgradeStatus(port: number, signature?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write(
        [
          "GET /voice/relay HTTP/1.1",
          `Host: 127.0.0.1:${port}`,
          "Upgrade: websocket",
          "Connection: Upgrade",
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
          "Sec-WebSocket-Version: 13",
          ...(signature ? [`X-Twilio-Signature: ${signature}`] : []),
          "",
          "",
        ].join("\r\n"),
      );
    });
    let data = "";
    socket.on("data", (chunk) => {
      data += chunk.toString();
      const match = data.match(/^HTTP\/1\.1 (\d{3})/);
      if (match) {
        socket.destroy();
        resolve(Number(match[1]));
      }
    });
    socket.on("error", reject);
    socket.setTimeout(3000, () => { socket.destroy(); reject(new Error("timeout")); });
  });
}

describe("Twilio signature verification", () => {
  it("matches Twilio's documented HMAC-SHA1 algorithm", () => {
    const params = { CallSid: "CA123", From: "+1555" };
    const manual = crypto.createHmac("sha1", TOKEN).update("https://x.test/voiceCallSidCA123From+1555").digest("base64");
    expect(computeTwilioSignature(TOKEN, "https://x.test/voice", params)).toBe(manual);
  });

  it("accepts a valid POST /voice signature and returns TwiML with hints", async () => {
    const base = "https://expo.example.test";
    const { url } = await boot({ PUBLIC_BASE_URL: base });
    const params = { CallSid: "CA1", From: "+15555550100", To: "+14422917537" };
    const res = await postVoice(url, params, computeTwilioSignature(TOKEN, `${base}/voice`, params));
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(xml).toContain("<ConversationRelay");
    expect(xml).toMatch(/hints="[^"]*Mesa Verde[^"]*karaage[^"]*"/i);
  });

  it("rejects invalid and missing signatures with 403", async () => {
    const { url } = await boot({ PUBLIC_BASE_URL: "https://expo.example.test" });
    expect((await postVoice(url, { CallSid: "CA1" }, "bogus")).status).toBe(403);
    expect((await postVoice(url, { CallSid: "CA1" })).status).toBe(403);
  });

  it("reconstructs the public URL from x-forwarded-proto and x-forwarded-host", async () => {
    const { url } = await boot();
    const params = { CallSid: "CA2" };
    const sig = computeTwilioSignature(TOKEN, "https://expo-voice.onrender.com/voice", params);
    const ok = await postVoice(url, params, sig, { "x-forwarded-proto": "https", "x-forwarded-host": "expo-voice.onrender.com" });
    expect(ok.status).toBe(200);
    const wrong = await postVoice(url, params, sig, { "x-forwarded-proto": "http", "x-forwarded-host": "expo-voice.onrender.com" });
    expect(wrong.status).toBe(403);
  });

  it("allows unsigned requests only when explicitly bypassed or when no token is set", async () => {
    const bypass = await boot({ ALLOW_UNSIGNED_TWILIO: "true" });
    expect((await postVoice(bypass.url, { CallSid: "CA3" })).status).toBe(200);
    const noToken = await boot({ TWILIO_AUTH_TOKEN: "" , SKIP_TWILIO_SIGNATURE: "" });
    expect((await postVoice(noToken.url, { CallSid: "CA3" })).status).toBe(200);
    expect(loadEnv({ TWILIO_AUTH_TOKEN: TOKEN }).skipTwilioSignature).toBe(false);
    expect(loadEnv({}).skipTwilioSignature).toBe(true);
  });

  it("verifies the ConversationRelay WebSocket handshake signature", async () => {
    const base = "https://expo.example.test";
    const { port } = await boot({ PUBLIC_BASE_URL: base });
    expect(await upgradeStatus(port, computeTwilioSignature(TOKEN, "wss://expo.example.test/voice/relay"))).toBe(101);
    expect(await upgradeStatus(port, computeTwilioSignature(TOKEN, "https://expo.example.test/voice/relay"))).toBe(101);
    expect(await upgradeStatus(port, "bad")).toBe(403);
    expect(await upgradeStatus(port)).toBe(403);

    const env = loadEnv({ TWILIO_AUTH_TOKEN: TOKEN, SKIP_TWILIO_SIGNATURE: "false", PUBLIC_BASE_URL: base });
    const req = { url: "/voice/relay", headers: { host: "expo.example.test", "x-twilio-signature": computeTwilioSignature(TOKEN, "wss://expo.example.test/voice/relay") } } as unknown as IncomingMessage;
    expect(validSocket(req, env)).toBe(true);
  });
});

describe("Deepgram hints", () => {
  const charcoal = loadRestaurant("restaurants/charcoal-service.yaml");

  it("includes restaurant, host, menu names, and phonetic aliases without duplicates", () => {
    const hints = buildHints(charcoal);
    const lower = hints.map((h) => h.toLowerCase());
    for (const term of ["charcoal bar", "palm desert", "elena", "chicken meatball skewer", "chicken thigh and green onion skewer", "chicken breast skewer", "tsukune", "negima", "karaage", "ramen", "yakitori", "edamame", "sesame"]) {
      expect(lower, term).toContain(term);
    }
    expect(new Set(lower).size).toBe(lower.length);
  });

  it("caps length and item count and strips commas", () => {
    const big = { ...charcoal, menu: Array.from({ length: 200 }, (_, i) => ({ ...charcoal.menu[0], name: `Dish ${i}, special` })) };
    const hints = buildHints(big);
    expect(hints.length).toBeLessThanOrEqual(HINTS_MAX_ITEMS);
    expect(hints.join(", ").length).toBeLessThanOrEqual(HINTS_MAX_CHARS);
    expect(hints.every((h) => !h.includes(","))).toBe(true);
    expect(buildHints(charcoal).join(", ").length).toBeLessThanOrEqual(HINTS_MAX_CHARS);
  });

  it("XML-escapes hints in the TwiML", () => {
    const odd = { ...charcoal, name: 'Charcoal & "Bar"' };
    const xml = buildConversationRelayTwiml({ restaurant: odd, wsUrl: "wss://x/voice/relay", actionUrl: "https://x/a", env: loadEnv({}) });
    const attr = xml.match(/ hints="([^"]*)"/)?.[1] ?? "";
    expect(attr).toContain("Charcoal &amp; &quot;Bar&quot;");
  });
});
