export function normalizePhone(input: string): string | null {
  const digits = input.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (input.trim().startsWith("+") && digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  return null;
}

export function speakPhone(e164: string): string {
  const digits = e164.replace(/\D/g, "");
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (national.length !== 10) return e164;
  return `${national.slice(0, 3)}-${national.slice(3, 6)}-${national.slice(6)}`;
}

export function extractPhone(text: string): { raw: string; e164: string } | null {
  const match = text.match(/(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]*)\d{3}[\s.-]*\d{4}/);
  if (!match) return null;
  const e164 = normalizePhone(match[0]);
  if (!e164) return null;
  return { raw: match[0], e164 };
}

const SMALL: Record<string, number> = {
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
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

export function parseNumberToken(token: string): number | undefined {
  const cleaned = token.toLowerCase().replace(/-/g, " ").trim();
  if (/^\d{1,3}$/.test(cleaned)) return Number(cleaned);
  if (cleaned in SMALL) return SMALL[cleaned];
  const parts = cleaned.split(/\s+/);
  if (parts.length === 2 && parts[0] in TENS && parts[1] in SMALL) return TENS[parts[0]] + SMALL[parts[1]];
  if (parts.length === 1 && parts[0] in TENS) return TENS[parts[0]];
  return undefined;
}
