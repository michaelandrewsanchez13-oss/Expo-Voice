import { describe, expect, it } from "vitest";
import { parseCook } from "../src/earpiece/parse.js";
import { toSpanishKitchen } from "../src/earpiece/spanish.js";
import { EarpieceHub } from "../src/earpiece/hub.js";
import { Kitchen } from "../src/kitchen/engine.js";
import { loadCharcoalMenu } from "../src/kitchen/menu.js";
import { loadEnv } from "../src/env.js";
import { nextCallLanguage } from "../src/voice/language.js";
import { buildConversationRelayTwiml } from "../src/voice/twiml.js";
import { buildEarpieceTwiml } from "../src/earpiece/twiml.js";
import { expoVoices } from "../src/voice/voices.js";
import { loadRestaurant } from "../src/restaurant.js";
import { fixture } from "./helpers.js";

describe("kitchen Spanish", () => {
  it("keeps the dish name and translates the ticket words", () => {
    expect(toSpanishKitchen("Fire table 12: two wagyu, one tsukune.")).toBe("Fuego mesa 12: dos wagyu, un tsukune.");
    expect(toSpanishKitchen("ALLERGY table 7, sesame, cucumber. Cold, answer back.")).toBe(
      "ALERGIA mesa 7, sésamo, cucumber. frío, contesta.",
    );
    expect(toSpanishKitchen("86 karaage. Do not fire another.")).toBe("86 karaage. No tires otra.");
  });

  it("speaks konro in Spanish and leaves cold in English", () => {
    const menu = loadCharcoalMenu();
    const kitchen = new Kitchen(menu, "expo");
    const ear = new EarpieceHub(kitchen);
    kitchen.submit({
      tableId: "t12",
      tableLabel: "12",
      wave: 0,
      at: 0,
      items: [{ itemId: "wagyu" }, { itemId: "cucumber", allergy: "sesame" }],
    });
    kitchen.advanceTo(30);
    expect(ear.logs.konro.some((line) => line.text.startsWith("Fuego mesa 12"))).toBe(true);
    expect(ear.logs.konro.some((line) => line.text.includes("wagyu"))).toBe(true);
    expect(ear.logs.cold.some((line) => line.text.includes("ALLERGY"))).toBe(true);
    expect(ear.logs.cold.some((line) => line.text.startsWith("Fuego"))).toBe(false);
  });

  it("accepts a Spanish ack", () => {
    expect(parseCook("oído")).toEqual({ type: "ack" });
    expect(parseCook("ochenta y seis karaage")).toEqual({ type: "86", item: "karaage" });
    expect(parseCook("necesito dos minutos en la mesa 8")).toEqual({ type: "extend", minutes: 2, table: "8" });
  });
});

describe("Elena language", () => {
  it("stays in English until the caller asks for Spanish", async () => {
    const { session } = fixture();
    const english = await session.say("What time are you open on Friday?");
    expect(english.text).toMatch(/Friday/);
    expect(session.callLanguage).toBe("en");
    const switched = await session.say("Can you speak Spanish?");
    expect(switched.text).toMatch(/español/);
    expect(session.callLanguage).toBe("es");
    const hours = await session.say("¿A qué hora abren el viernes?");
    expect(hours.text).toMatch(/viernes/);
    expect(hours.text).toMatch(/abrimos/);
  });

  it("switches to Spanish on short prompts and stays in Spanish until caller asks for English", () => {
    expect(nextCallLanguage("sí", "en", "es")).toBe("es");
    expect(nextCallLanguage("Miguel", "es", "en")).toBe("es");
    expect(nextCallLanguage("760 285 2299", "es", "en")).toBe("es");
    expect(nextCallLanguage("Can you speak English?", "es", "en")).toBe("en");
  });
});

describe("ElevenLabs voices", () => {
  it("falls back to Google when the voice ids are blank", () => {
    const env = loadEnv({ EXPO_TTS_PROVIDER: "ElevenLabs" });
    const voices = expoVoices(env);
    expect(voices.en.provider).toBe("Google");
    expect(voices.es.provider).toBe("Google");
  });

  it("uses ElevenLabs v4 when a voice id is set, and Google when the provider says so", () => {
    const eleven = expoVoices(loadEnv({ EXPO_TTS_PROVIDER: "ElevenLabs", EXPO_TTS_VOICE: "21m00Tcm4TlvDq8ikWAM", EXPO_VOICE_ES: "6xftrpatV0jGmFHxDjUv-v4" }));
    expect(eleven.en).toMatchObject({ provider: "ElevenLabs", voice: "21m00Tcm4TlvDq8ikWAM-v4" });
    expect(eleven.es.voice).toBe("6xftrpatV0jGmFHxDjUv-v4");
    const google = expoVoices(loadEnv({ EXPO_TTS_PROVIDER: "Google", EXPO_TTS_VOICE: "21m00Tcm4TlvDq8ikWAM" }));
    expect(google.en.provider).toBe("Google");
  });

  it("declares English and Spanish on Elena's ConversationRelay", () => {
    const xml = buildConversationRelayTwiml({
      restaurant: loadRestaurant("restaurants/mesa-verde.yaml"),
      wsUrl: "wss://example.test/voice/relay",
      actionUrl: "https://example.test/voice/relay-action",
      env: loadEnv({ EXPO_TTS_PROVIDER: "ElevenLabs", ELENA_VOICE_EN: "21m00Tcm4TlvDq8ikWAM", ELENA_VOICE_ES: "6xftrpatV0jGmFHxDjUv" }),
    });
    expect(xml).toContain('ttsProvider="ElevenLabs"');
    expect(xml).toContain('transcriptionLanguage="multi"');
    expect(xml).toContain('code="es-US"');
    expect(xml).toContain("21m00Tcm4TlvDq8ikWAM-v4");
  });

  it("opens a Spanish earpiece on the Spanish voice", () => {
    const voices = expoVoices(loadEnv({ EXPO_TTS_PROVIDER: "ElevenLabs", EXPO_VOICE_ES: "6xftrpatV0jGmFHxDjUv" }));
    const xml = buildEarpieceTwiml({
      wsUrl: "wss://example.test/earpiece/relay",
      actionUrl: "https://example.test/earpiece/voice-done",
      station: "konro",
      voice: "en-US-Neural2-F",
      language: "es",
      tts: voices.es,
    });
    expect(xml).toContain('ttsLanguage="es-US"');
    expect(xml).toContain('ttsProvider="ElevenLabs"');
    expect(xml).toContain("oído");
  });
});
