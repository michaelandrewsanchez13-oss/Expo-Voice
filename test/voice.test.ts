import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";
import { loadRestaurant } from "../src/restaurant.js";
import { buildConversationRelayTwiml } from "../src/voice/twiml.js";
import { isFiller } from "../src/voice/relay.js";
import { evaluateAvailability, normalizeServiceTime } from "../src/agent/availability.js";
import { gradeCalls } from "../src/review/grader.js";
import { submitOrder } from "../src/ordering/submit.js";
import { Store } from "../src/store.js";

const build = (env = loadEnv({})) =>
  buildConversationRelayTwiml({
    restaurant: loadRestaurant("restaurants/charcoal-service.yaml"),
    wsUrl: "wss://example.test/voice/relay",
    actionUrl: "https://example.test/voice/relay-action",
    env,
  });

describe("Elena ConversationRelay voice", () => {
  it("uses Google en-US-Chirp3-HD-Aoede, single consistent Spanish voice, Deepgram nova-3, and smart turn detection", () => {
    const xml = build();
    expect(xml).toMatch(/<ConversationRelay [^>]*ttsProvider="Google"/);
    expect(xml).toMatch(/<ConversationRelay [^>]*voice="en-US-Chirp3-HD-Aoede"/);
    expect(xml).toContain('transcriptionProvider="Deepgram"');
    expect(xml).toContain('speechModel="nova-3-general"');
    expect(xml).toContain('turnDetection="true"');
    expect(xml).toContain('turnMinSilence="700"');
    expect(xml).toContain('speechTimeout="2000"');
    expect(xml).toContain('eotThreshold="0.85"');
    expect(xml).toContain('ignoreBackchannel="true"');
    expect(xml).toContain('interruptSensitivity="low"');
    expect(xml).toContain('echoPromptFiltering="true"');
    expect(xml).toContain('<Language code="en-US" ttsProvider="Google" voice="en-US-Chirp3-HD-Aoede"');
    expect(xml).toContain('<Language code="es-US" ttsProvider="Google" voice="es-US-Neural2-A"');
    expect(xml).not.toContain('code="es-ES"');
    expect(xml).not.toContain("<Failover");
    expect(xml).toContain('welcomeGreeting="Charcoal Bar, Palm Desert, this is Elena speaking, how may I help you?"');
  });

  it("lets env vars switch the provider and voice", () => {
    const eleven = build(loadEnv({ CONVERSATION_RELAY_TTS_PROVIDER: "ElevenLabs", CONVERSATION_RELAY_VOICE: "21m00Tcm4TlvDq8ikWAM" }));
    expect(eleven).toMatch(/<ConversationRelay [^>]*ttsProvider="ElevenLabs"/);
    expect(eleven).toContain('voice="21m00Tcm4TlvDq8ikWAM-v4"');
    const customGoogle = build(loadEnv({ CONVERSATION_RELAY_TTS_PROVIDER: "Google", CONVERSATION_RELAY_VOICE: "en-US-Neural2-F" }));
    expect(customGoogle).toMatch(/<ConversationRelay [^>]*ttsProvider="Google"[^>]*voice="en-US-Neural2-F"/);
  });

  it("never drops digit fragments as filler", () => {
    expect(isFiller("0.")).toBe(false);
    expect(isFiller("5")).toBe(false);
    expect(isFiller("442")).toBe(false);
    expect(isFiller("Mike.")).toBe(false);
    expect(isFiller("uh")).toBe(true);
    expect(isFiller("hello?")).toBe(true);
    expect(isFiller("okay")).toBe(true);
  });

  it("normalizes dinner-only AM times like 07:45 to 19:45 before opening", () => {
    const charcoal = loadRestaurant("restaurants/charcoal-service.yaml");
    // Wednesday 2026-12-23 at 3:58 PM PST (23:58 UTC)
    const now = new Date("2026-12-23T23:58:00.000Z");
    expect(normalizeServiceTime(charcoal, "2026-12-23", "07:45")).toBe("19:45");
    const avail = evaluateAvailability(charcoal, new Store(), "2026-12-23", "07:45", 2, now);
    expect(avail.available).toBe(true);
  });

  it("rejects blank or placeholder customerName on submit_order", async () => {
    const charcoal = loadRestaurant("restaurants/charcoal-service.yaml");
    const blank = await submitOrder(
      {
        service: "takeout",
        customerName: "   ",
        lines: [{ itemId: "karaage", quantity: 1, modifiers: [] }],
      },
      { restaurant: charcoal, store: new Store(), callSid: "CA_test", now: new Date(), setOrderId: () => {}, setOutcome: () => {}, kitchen: null },
    );
    expect(blank.ok).toBe(false);
    expect(blank.error).toBe("missing_name");
  });

  it("flags spoken order codes in deterministic call grading", () => {
    const flags = gradeCalls([
      {
        callTag: "CA_code_",
        startedAt: new Date().toISOString(),
        endedAt: null,
        avgMs: 650,
        maxMs: 650,
        fallbackTurns: 0,
        turns: [
          {
            turn: 1,
            heard: "Takeout Karaage for Mike",
            replied: "Your order is in. Your order code is CB-D823.",
            ms: 650,
            tools: ["submit_order"],
            fallback: false,
          },
        ],
      },
    ]);
    expect(flags.some((f) => f.kind === "spoken_order_code")).toBe(true);
  });
});
