import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";
import { loadRestaurant } from "../src/restaurant.js";
import { buildConversationRelayTwiml } from "../src/voice/twiml.js";

const build = (env = loadEnv({})) =>
  buildConversationRelayTwiml({
    restaurant: loadRestaurant("restaurants/charcoal-service.yaml"),
    wsUrl: "wss://example.test/voice/relay",
    actionUrl: "https://example.test/voice/relay-action",
    env,
  });

describe("Elena ConversationRelay voice", () => {
  it("uses the built-in ElevenLabs voice with v4, Deepgram nova-3, and provider failover", () => {
    const xml = build();
    expect(xml).toMatch(/<ConversationRelay [^>]*ttsProvider="ElevenLabs"/);
    expect(xml).toMatch(/<ConversationRelay [^>]*voice="21m00Tcm4TlvDq8ikWAM-v4"/);
    expect(xml).toContain('transcriptionProvider="Deepgram"');
    expect(xml).toContain('speechModel="nova-3-general"');
    expect(xml).toContain('<Language code="en-US" ttsProvider="ElevenLabs" voice="21m00Tcm4TlvDq8ikWAM-v4"');
    expect(xml).not.toContain("<Failover");
    expect(xml).toContain('welcomeGreeting="Charcoal Bar, Palm Desert, this is Elena speaking, how may I help you?"');
  });

  it("lets env vars switch the provider and voice", () => {
    const custom = build(loadEnv({ CONVERSATION_RELAY_VOICE: "21m00Tcm4TlvDq8ikWAM" }));
    expect(custom).toContain('voice="21m00Tcm4TlvDq8ikWAM-v4"');
    const google = build(loadEnv({ CONVERSATION_RELAY_TTS_PROVIDER: "Google" }));
    expect(google).toMatch(/<ConversationRelay [^>]*ttsProvider="Google"[^>]*voice="en-US-Neural2-F"|<ConversationRelay [^>]*voice="en-US-Neural2-F"/);
  });
});
