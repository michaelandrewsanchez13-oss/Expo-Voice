import { escapeXml } from "../voice/twiml.js";
import { isEarRole, type EarRole } from "./roles.js";

export function buildEarpieceTwiml(input: { wsUrl: string; actionUrl: string; station: EarRole | null; voice: string }): string {
  const greeting = input.station
    ? `${title(input.station)}, Expo in your ear. One earbud. Say heard when you copy.`
    : "Expo in your ear. Say your station: konro, fry, wok, cold, pastry, bar, pass, sous, or chef.";
  const station = input.station ? `<Parameter name="station" value="${escapeXml(input.station)}" />` : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="${escapeXml(input.actionUrl)}">
    <ConversationRelay url="${escapeXml(input.wsUrl)}" welcomeGreeting="${escapeXml(greeting)}" language="en-US" ttsProvider="Google" voice="${escapeXml(input.voice)}" transcriptionProvider="Deepgram" speechModel="nova-2-general" interruptible="true" hints="heard, eighty-six, refire, behind, konro, fry, wok, cold, pastry, bar, pass, sous, chef" dtmfDetection="false">
      ${station}
    </ConversationRelay>
  </Connect>
</Response>`;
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
