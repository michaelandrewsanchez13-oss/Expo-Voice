import type { TtsVoice } from "../voice/voices.js";
import { escapeXml } from "../voice/twiml.js";
import { isEarRole, type EarRole } from "./roles.js";

export function buildEarpieceTwiml(input: {
  wsUrl: string;
  actionUrl: string;
  station: EarRole | null;
  voice: string;
  language?: "en" | "es";
  tts?: TtsVoice;
}): string {
  const spanish = input.language === "es";
  const greeting = spanish ? spanishGreeting(input.station) : englishGreeting(input.station);
  const provider = input.tts?.provider ?? "Google";
  const voice = input.tts?.voice ?? input.voice;
  const code = spanish ? "es-US" : "en-US";
  const station = input.station ? `<Parameter name="station" value="${escapeXml(input.station)}" />` : "";
  const hints = spanish
    ? "oído, escuchado, ochenta y seis, repite, atrás, konro, frío, wok"
    : "heard, eighty-six, refire, behind, konro, fry, wok, cold, pastry, bar, pass, sous, chef";
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="${escapeXml(input.actionUrl)}">
    <ConversationRelay url="${escapeXml(input.wsUrl)}" welcomeGreeting="${escapeXml(greeting)}" ttsLanguage="${code}" transcriptionLanguage="${code}" ttsProvider="${escapeXml(provider)}" voice="${escapeXml(voice)}" transcriptionProvider="Deepgram" speechModel="nova-3-general" interruptible="true" hints="${escapeXml(hints)}" dtmfDetection="false">
      ${station}
    </ConversationRelay>
  </Connect>
</Response>`;
}

function englishGreeting(station: EarRole | null): string {
  return station
    ? `${title(station)}, Expo in your ear. One earbud. Say heard when you copy.`
    : "Expo in your ear. Say your station: konro, fry, wok, cold, pastry, bar, pass, sous, or chef.";
}

function spanishGreeting(station: EarRole | null): string {
  return station
    ? `${title(station)}, Expo en el oído. Un audífono. Di oído cuando copies.`
    : "Expo en el oído. Di tu estación: konro, fry, wok, frío, pastelería, barra, pase, sous, o chef.";
}

export function stationQuery(value: unknown): EarRole | null {
  if (typeof value !== "string") return null;
  const name = value.toLowerCase() === "chef" ? "exec" : value.toLowerCase();
  return isEarRole(name) ? name : null;
}

function title(role: EarRole): string {
  if (role === "exec") return "Chef";
  return role.charAt(0).toUpperCase() + role.slice(1);
}
