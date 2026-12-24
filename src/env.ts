import path from "node:path";
import { repoRoot } from "./root.js";
import { normalizePhone } from "./phones.js";

export type LlmChoice = "auto" | "openai" | "anthropic" | "gemini" | "local";

export type Env = {
  port: number;
  publicBaseUrl: string | null;
  restaurantConfig: string;
  storePath: string;
  llmProvider: LlmChoice;
  openAiKey: string | null;
  openAiModel: string;
  anthropicKey: string | null;
  anthropicModel: string;
  geminiKey: string | null;
  geminiModel: string;
  twilioAccountSid: string | null;
  twilioAuthToken: string | null;
  twilioPhoneNumber: string | null;
  humanTransferNumber: string | null;
  dashboardToken: string | null;
  skipTwilioSignature: boolean;
  allowUnsignedTwilio: boolean;
  demoRoutes: boolean;
  kitchenWebhookUrl: string | null;
  kitchenSmsNumber: string | null;
  expoTtsProvider: "ElevenLabs" | "Google";
  relayTtsProvider: "ElevenLabs" | "Google";
  relayVoice: string;
  elenaVoiceEn: string | null;
  elenaVoiceEs: string | null;
  expoVoiceEn: string | null;
  expoVoiceEs: string | null;
};

function blank(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const provider = (blank(source.LLM_PROVIDER) ?? "auto").toLowerCase();
  if (!["auto", "openai", "anthropic", "gemini", "local"].includes(provider)) {
    throw new Error("LLM_PROVIDER must be auto, openai, anthropic, gemini, or local");
  }
  const transfer = blank(source.HUMAN_TRANSFER_NUMBER);
  const twilioNumber = blank(source.TWILIO_PHONE_NUMBER);
  const kitchenSms = blank(source.KITCHEN_SMS_NUMBER);
  return {
    port: Number(source.PORT || 4317),
    publicBaseUrl: blank(source.PUBLIC_BASE_URL)?.replace(/\/$/, "") ?? null,
    restaurantConfig: blank(source.RESTAURANT_CONFIG) ?? "restaurants/mesa-verde.yaml",
    storePath: blank(source.STORE_PATH)
      ? path.resolve(repoRoot, blank(source.STORE_PATH)!)
      : blank(source.DATA_DIR)
        ? path.join(path.resolve(blank(source.DATA_DIR)!), "store.json")
        : path.resolve(repoRoot, "data/store.json"),
    llmProvider: provider as LlmChoice,
    openAiKey: blank(source.OPENAI_API_KEY),
    openAiModel: blank(source.OPENAI_MODEL) ?? "gpt-4o-mini",
    anthropicKey: blank(source.ANTHROPIC_API_KEY),
    anthropicModel: blank(source.ANTHROPIC_MODEL) ?? "claude-sonnet-4-5",
    geminiKey: blank(source.GEMINI_API_KEY),
    geminiModel: blank(source.GEMINI_MODEL) ?? "gemini-flash-latest",
    twilioAccountSid: blank(source.TWILIO_ACCOUNT_SID),
    twilioAuthToken: blank(source.TWILIO_AUTH_TOKEN),
    twilioPhoneNumber: twilioNumber ? normalizePhone(twilioNumber) ?? twilioNumber : null,
    humanTransferNumber: transfer ? normalizePhone(transfer) ?? transfer : null,
    dashboardToken: blank(source.DASHBOARD_TOKEN),
    skipTwilioSignature: flag(source.SKIP_TWILIO_SIGNATURE, !blank(source.TWILIO_AUTH_TOKEN)),
    allowUnsignedTwilio: flag(source.ALLOW_UNSIGNED_TWILIO, false),
    demoRoutes: flag(source.DEMO_ROUTES, true),
    kitchenWebhookUrl: blank(source.KITCHEN_WEBHOOK_URL),
    kitchenSmsNumber: kitchenSms ? normalizePhone(kitchenSms) : null,
    relayTtsProvider: (blank(source.CONVERSATION_RELAY_TTS_PROVIDER) ?? "Google").toLowerCase() === "elevenlabs" ? "ElevenLabs" : "Google",
    relayVoice: blank(source.CONVERSATION_RELAY_VOICE) ?? "en-US-Chirp3-HD-Aoede",
    expoTtsProvider: (blank(source.EXPO_TTS_PROVIDER) ?? "ElevenLabs").toLowerCase() === "google" ? "Google" : "ElevenLabs",
    elenaVoiceEn: blank(source.ELENA_VOICE_EN),
    elenaVoiceEs: blank(source.ELENA_VOICE_ES),
    expoVoiceEn: blank(source.EXPO_TTS_VOICE),
    expoVoiceEs: blank(source.EXPO_VOICE_ES),
  };
}

export function resolvedProvider(env: Env): "openai" | "anthropic" | "gemini" | "local" {
  if (env.llmProvider === "local") return "local";
  if (env.llmProvider === "openai") {
    if (!env.openAiKey) throw new Error("OPENAI_API_KEY is required when LLM_PROVIDER=openai");
    return "openai";
  }
  if (env.llmProvider === "anthropic") {
    if (!env.anthropicKey) throw new Error("ANTHROPIC_API_KEY is required when LLM_PROVIDER=anthropic");
    return "anthropic";
  }
  if (env.llmProvider === "gemini") {
    if (!env.geminiKey) throw new Error("GEMINI_API_KEY is required when LLM_PROVIDER=gemini");
    return "gemini";
  }
  if (env.openAiKey) return "openai";
  if (env.geminiKey) return "gemini";
  if (env.anthropicKey) return "anthropic";
  return "local";
}
