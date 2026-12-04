import type { Restaurant } from "../restaurant.js";
import type { Handoff } from "../types.js";

export function buildConversationRelayTwiml(input: {
  restaurant: Restaurant;
  wsUrl: string;
  actionUrl: string;
}): string {
  const voice = input.restaurant.voice;
  const hints = [input.restaurant.name, input.restaurant.city, "El Paseo", ...input.restaurant.menu.map((item) => item.name)].join(", ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="${escapeXml(input.actionUrl)}">
    <ConversationRelay url="${escapeXml(input.wsUrl)}" welcomeGreeting="${escapeXml(input.restaurant.greeting)}" language="${escapeXml(voice.language)}" ttsProvider="${escapeXml(voice.ttsProvider)}" voice="${escapeXml(voice.voice)}" transcriptionProvider="${escapeXml(voice.transcriptionProvider)}" speechModel="${escapeXml(voice.speechModel)}" interruptible="${escapeXml(voice.interruptible)}" hints="${escapeXml(hints)}" dtmfDetection="true" applicationReconnect="true">
      <Parameter name="restaurantId" value="${escapeXml(input.restaurant.id)}" />
    </ConversationRelay>
  </Connect>
</Response>`;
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
