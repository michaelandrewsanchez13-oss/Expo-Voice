export type CallLanguage = "en" | "es";

const ASK_ES = /\b(speak spanish|in spanish|en espanol|habla espanol|puedes hablar espanol|puede hablar espanol)\b/;
const ASK_EN = /\b(speak english|in english|en ingles|habla ingles|puedes hablar ingles)\b/;
const MARKERS = /\b(hola|buenas|buenos dias|buenas tardes|buenas noches|gracias|por favor|quiero|necesito|alergia|reserva|reservacion|horario|abren|cierran|viernes|sabado|domingo|lunes|martes|miercoles|jueves)\b/;

export function nextCallLanguage(text: string, current: CallLanguage, detected?: string): CallLanguage {
  const folded = fold(text);
  if (ASK_EN.test(folded)) return "en";
  if (ASK_ES.test(folded)) return "es";
  const tag = (detected ?? "").toLowerCase();
  if (current === "es") {
    // Stay in Spanish (and keep the same Spanish voice) through names, digits, and closing
    // unless the caller explicitly asks to switch to English.
    return "es";
  }
  if (tag.startsWith("es")) return "es";
  if (MARKERS.test(folded)) return "es";
  return current;
}

export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

/** Map any language tag to the two TTS languages declared in TwiML, so Spanish always uses es-US-Neural2-A. */
export function normalizeTtsLanguage(tag: string | undefined, fallback: "en-US" | "es-US" = "en-US"): "en-US" | "es-US" {
  const value = (tag ?? "").trim().toLowerCase();
  if (!value) return fallback;
  if (value === "es" || value.startsWith("es-") || value.startsWith("es_")) return "es-US";
  if (value === "en" || value.startsWith("en-") || value.startsWith("en_")) return "en-US";
  return fallback;
}
