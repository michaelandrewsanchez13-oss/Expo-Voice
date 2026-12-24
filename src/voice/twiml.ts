import type { Env } from "../env.js";
import type { Restaurant } from "../restaurant.js";
import type { Handoff } from "../types.js";
import { elenaVoices, type TtsProviderName, type TtsVoice } from "./voices.js";

export function buildConversationRelayTwiml(input: {
  restaurant: Restaurant;
  wsUrl: string;
  actionUrl: string;
  env?: Env;
}): string {
  const voice = input.restaurant.voice;
  const pair = input.env ? elenaVoices(input.env) : null;
  // Elena's English voice defaults to Google en-US-Chirp3-HD-Aoede (configurable via CONVERSATION_RELAY_TTS_PROVIDER / CONVERSATION_RELAY_VOICE).
  const english: TtsVoice = input.env
    ? input.env.relayTtsProvider === "ElevenLabs"
      ? { provider: "ElevenLabs", voice: withElevenLabsV4(input.env.relayVoice), code: "en-US" }
      : pair?.en.provider === "ElevenLabs" && input.env.elenaVoiceEn
        ? pair.en
        : { provider: "Google", voice: input.env.relayVoice, code: "en-US" }
    : { provider: (voice.ttsProvider === "ElevenLabs" ? "ElevenLabs" : "Google") as TtsProviderName, voice: voice.voice, code: "en-US" };
  // Single consistent Spanish voice across both es-US and es-ES so Spanish calls never flip voices mid-call.
  const spanish = pair?.es ?? { provider: "Google", voice: "es-US-Neural2-A", code: "es-US" as const };
  const hints = [input.restaurant.name, input.restaurant.city, "El Paseo", "español", "spanish", ...input.restaurant.menu.map((item) => item.name)].join(", ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="${escapeXml(input.actionUrl)}">
    <ConversationRelay url="${escapeXml(input.wsUrl)}" welcomeGreeting="${escapeXml(input.restaurant.greeting)}" ttsLanguage="en-US" transcriptionLanguage="multi" ttsProvider="${escapeXml(english.provider)}" voice="${escapeXml(english.voice)}" transcriptionProvider="Deepgram" speechModel="nova-3-general" turnDetection="true" turnMinSilence="700" speechTimeout="2000" eotThreshold="0.85" ignoreBackchannel="true" interruptible="${escapeXml(voice.interruptible)}" hints="${escapeXml(hints)}" dtmfDetection="true" applicationReconnect="true">
      ${languageNoun(english, "en-US,es-US", "en-US")}
      ${languageNoun(spanish, "mesa, alergia, reserva, horario", "es-US")}
      ${languageNoun(spanish, "mesa, alergia, reserva, horario", "es-ES")}
      <Parameter name="restaurantId" value="${escapeXml(input.restaurant.id)}" />
    </ConversationRelay>
  </Connect>
</Response>`;
}

function languageNoun(voice: Pick<TtsVoice, "provider" | "voice"> & { code?: string }, hints: string, code?: string): string {
  const lang = code ?? voice.code ?? "en-US";
  return `<Language code="${escapeXml(lang)}" ttsProvider="${escapeXml(voice.provider)}" voice="${escapeXml(voice.voice)}" transcriptionProvider="Deepgram" speechModel="nova-3-general" hints="${escapeXml(hints)}" />`;
}

export function buildHandoffTwiml(handoff: Handoff | null, callerId?: string): string {
  if (handoff?.reasonCode === "live-agent-handoff" && handoff.transferNumber) {
    const caller = callerId ? ` callerId="${escapeXml(callerId)}"` : "";
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Dial${caller}>
    <Number>${escapeXml(handoff.transferNumber)}</Number>
  </Dial>
</Response>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`;
}

export function parseHandoff(raw: unknown): Handoff | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const value = JSON.parse(raw) as Partial<Handoff>;
    if (value.reasonCode === "live-agent-handoff" || value.reasonCode === "goodbye") {
      return {
        reasonCode: value.reasonCode,
        reason: typeof value.reason === "string" ? value.reason : "",
        transferNumber: typeof value.transferNumber === "string" ? value.transferNumber : undefined,
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function withElevenLabsV4(id: string): string {
  const trimmed = id.trim();
  if (/-v\d/.test(trimmed) || /flash_v|turbo_v/.test(trimmed)) return trimmed;
  return `${trimmed}-v4`;
}
