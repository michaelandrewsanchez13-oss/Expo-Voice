export type CookCommand =
  | { type: "ack"; detail?: string }
  | { type: "extend"; minutes: number; table?: string }
  | { type: "86"; item: string }
  | { type: "refire"; table: string; item?: string }
  | { type: "behind"; table?: string }
  | { type: "unknown"; text: string };

const NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

export function parseCook(text: string): CookCommand {
  const raw = text.trim().replace(/[.!?]+$/g, "");
  const lower = raw.toLowerCase().replace(/\s+/g, " ");
  if (!lower) return { type: "unknown", text: raw };

  if (/^behind\b/.test(lower)) {
    const table = tableOf(lower);
    return table ? { type: "behind", table } : { type: "behind" };
  }

  const eightysix = lower.match(/^(?:eighty[ -]?six|86)\s+(.+)$/);
  if (eightysix?.[1]) return { type: "86", item: eightysix[1].trim() };

  const refire = lower.match(/^refire\s+(?:table\s+)?([a-z0-9]+)\s*(.*)$/);
  if (refire?.[1]) return { type: "refire", table: refire[1], item: refire[2]?.trim() || undefined };

  const need = lower.match(/^need\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+minutes?(?:\s+on)?(?:\s+table\s+([a-z0-9]+))?/);
  if (need?.[1]) return { type: "extend", minutes: wordNumber(need[1]), table: need[2] };

  if (/^(heard|copy|copied|yes chef|got it|heard that)\b/.test(lower)) {
    const detail = lower.replace(/^(heard|copy|copied|yes chef|got it|heard that)[, ]*/, "").trim();
    return { type: "ack", detail: detail || undefined };
  }

  return { type: "unknown", text: raw };
}

function wordNumber(value: string): number {
  return NUMBERS[value] ?? Number(value);
}

function tableOf(text: string): string | undefined {
  return text.match(/table\s+([a-z0-9]+)/)?.[1];
}
