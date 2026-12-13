import type { Env } from "../env.js";

export type TtsProviderName = "ElevenLabs" | "Google";

export type TtsVoice = {
  provider: TtsProviderName;
  voice: string;
  code: "en-US" | "es-US";
};

export type VoicePair = { en: TtsVoice; es: TtsVoice };

const GOOGLE_EN = "en-US-Neural2-F";
const GOOGLE_ES = "es-US-Neural2-A";

/** ElevenLabs through ConversationRelay when a voice id is set. Otherwise Google. */
export function voicePair(env: Env, englishId: string | null, spanishId: string | null, englishGoogle = GOOGLE_EN): VoicePair {
  const eleven = env.expoTtsProvider === "ElevenLabs";
  return {
    en: choose(eleven, englishId, GOOGLE_EN, englishGoogle, "en-US"),
    es: choose(eleven, spanishId, GOOGLE_ES, GOOGLE_ES, "es-US"),
  };
}

export function elenaVoices(env: Env): VoicePair {
  return voicePair(env, env.elenaVoiceEn, env.elenaVoiceEs, env.elenaVoiceEn ? GOOGLE_EN : GOOGLE_EN);
}

export function expoVoices(env: Env): VoicePair {
  return voicePair(env, env.expoVoiceEn, env.expoVoiceEs, env.expoVoiceEn ?? GOOGLE_EN);
}

function choose(eleven: boolean, id: string | null, googleWhenOff: string, googleFallback: string, code: "en-US" | "es-US"): TtsVoice {
  if (eleven && id) return { provider: "ElevenLabs", voice: withV4(id), code };
  return { provider: "Google", voice: eleven ? googleFallback : googleWhenOff, code };
}

function withV4(id: string): string {
  const trimmed = id.trim();
  if (/-v\d/.test(trimmed) || /flash_v|turbo_v/.test(trimmed)) return trimmed;
  return `${trimmed}-v4`;
}
