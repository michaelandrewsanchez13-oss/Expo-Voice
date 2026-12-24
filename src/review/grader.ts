import type { ReviewCall, ReviewTurn } from "./store.js";
import { summarize } from "./store.js";

export type FlagKind =
  | "upsell"
  | "kitchen_permission"
  | "pickup_time_offer"
  | "japanese_skewer_term"
  | "spoken_order_code"
  | "slow_turn"
  | "fallback";

export type Flag = { callTag: string; turn: number; kind: FlagKind; detail: string };

export const FLAG_LABELS: Record<FlagKind, string> = {
  upsell: "Unsolicited upsell / filler",
  kitchen_permission: "Asked permission to send to kitchen",
  pickup_time_offer: "Asked for / offered a custom pickup time",
  japanese_skewer_term: "Used Japanese skewer term caller didn't say",
  spoken_order_code: "Spoke internal order/confirmation code aloud",
  slow_turn: "Slow turn (> 2500 ms)",
  fallback: "Fell back from Gemini",
};

const UPSELL = /would you like to add|anything else|\bappetizers?\b|\bedamame\b|\bfries\b/i;
const PERMISSION = /shall i send|would you like me to send|should i place/i;
const PICKUP = /what time would you like to pick|when would you like to pick|what time (?:would|will) you (?:like to )?(?:pick|come)/i;
const JAPANESE = /\b(tsukune|negima)\b/gi;
const ORDER_CODE = /\b(?:CB|MV)-[A-Z0-9]{4}\b|\bCB[-\s](?:zero|[0-9A-Z])[-\s][0-9A-Z]{1,3}\b/i;
export const SLOW_MS = 2500;

export function gradeTurn(callTag: string, turn: ReviewTurn): Flag[] {
  const flags: Flag[] = [];
  const reply = turn.replied ?? "";
  const add = (kind: FlagKind, detail: string) => flags.push({ callTag, turn: turn.turn, kind, detail });
  if (turn.ignoredFiller || (turn.queued && !reply)) return flags;
  const upsell = reply.match(UPSELL);
  if (upsell) add("upsell", upsell[0]);
  const permission = reply.match(PERMISSION);
  if (permission) add("kitchen_permission", permission[0]);
  const pickup = reply.match(PICKUP);
  if (pickup) add("pickup_time_offer", pickup[0]);
  for (const m of reply.matchAll(JAPANESE)) {
    if (!new RegExp(`\\b${m[1]}\\b`, "i").test(turn.heard ?? "")) add("japanese_skewer_term", m[1]);
  }
  const codeMatch = reply.match(ORDER_CODE);
  if (codeMatch) add("spoken_order_code", codeMatch[0]);
  if (turn.ms > SLOW_MS) add("slow_turn", `${turn.ms} ms`);
  if (turn.fallback || (turn.provider && turn.provider !== "gemini" && reply)) add("fallback", turn.provider ?? "fallback");
  return flags;
}

export function gradeCalls(calls: ReviewCall[]): Flag[] {
  return calls.flatMap((call) => call.turns.flatMap((turn) => gradeTurn(call.callTag, turn)));
}

/** Parse TURN / CALL_END JSON lines out of Render logs or any log file. */
export function parseLogCalls(text: string): ReviewCall[] {
  const byTag = new Map<string, ReviewCall>();
  const ended: ReviewCall[] = [];
  const order: ReviewCall[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\u001b\[[0-9;]*m/g, "");
    const endIdx = line.indexOf("CALL_END {");
    if (endIdx >= 0) {
      const parsed = safeJson(line.slice(endIdx + "CALL_END ".length)) as ReviewCall | null;
      if (parsed && Array.isArray(parsed.turns)) {
        ended.push(parsed);
        byTag.delete(parsed.callTag);
      }
      continue;
    }
    const idx = line.indexOf("TURN {");
    if (idx < 0) continue;
    const t = safeJson(line.slice(idx + "TURN ".length)) as (ReviewTurn & { call?: string }) | null;
    if (!t) continue;
    const tag = String(t.call ?? "unknown");
    let call = byTag.get(tag);
    if (!call) {
      call = { callTag: tag, startedAt: "", endedAt: null, turns: [], avgMs: 0, maxMs: 0, fallbackTurns: 0 };
      byTag.set(tag, call);
      order.push(call);
    }
    const { call: _c, ...turn } = t;
    call.turns.push({ ...turn, tools: Array.isArray(turn.tools) ? turn.tools : [] });
  }
  const all = [...ended, ...order.filter((c) => byTag.get(c.callTag) === c)];
  for (const call of all) summarize(call);
  return all;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text.trim());
  } catch {
    return null;
  }
}

export type Proposals = {
  faqAdditions: Array<{ question: string; suggestedAnswer: string }>;
  menuAliases: Array<{ alias: string; item: string }>;
  promptTweaks: Array<{ change: string; example: string }>;
  qaScenarios: Array<{ name: string; turns: string[]; expect: string }>;
};

export function renderReport(calls: ReviewCall[], flags: Flag[], proposals: Proposals | null, llmNote?: string): string {
  const lines: string[] = [];
  const turns = calls.reduce((n, c) => n + c.turns.filter((t) => t.replied).length, 0);
  lines.push("# Elena call review", "");
  lines.push(`Calls: ${calls.length} · Answered turns: ${turns} · Flags: ${flags.length}`, "");
  lines.push("## Rule checks", "");
  const kinds = Object.keys(FLAG_LABELS) as FlagKind[];
  for (const kind of kinds) {
    const hits = flags.filter((f) => f.kind === kind);
    lines.push(`- **${FLAG_LABELS[kind]}:** ${hits.length}`);
    for (const hit of hits.slice(0, 8)) lines.push(`  - ${hit.callTag} turn ${hit.turn}: ${hit.detail}`);
  }
  lines.push("", "## Calls", "");
  for (const call of calls) {
    lines.push(`### ${call.callTag} · avg ${call.avgMs} ms · max ${call.maxMs} ms · fallbacks ${call.fallbackTurns}`);
    for (const t of call.turns) {
      if (t.ignoredFiller) {
        lines.push(`- (${t.turn}) filler ignored: "${t.heard}"`);
        continue;
      }
      if (t.queued && !t.replied) {
        lines.push(`- (${t.turn}) queued: "${t.heard}"`);
        continue;
      }
      const tools = t.tools?.length ? ` [${t.tools.join(", ")}]` : "";
      lines.push(`- (${t.turn}) Caller: ${t.heard}`);
      lines.push(`  Elena (${t.ms} ms)${tools}: ${t.replied}`);
    }
    lines.push("");
  }
  lines.push("## Proposed upgrades", "");
  if (!proposals) {
    lines.push(llmNote ?? "LLM synthesis skipped.");
    return lines.join("\n");
  }
  const section = (title: string, items: string[]) => {
    lines.push(`### ${title} (${items.length})`);
    lines.push(...(items.length ? items.map((i) => `- ${i}`) : ["- none"]));
    lines.push("");
  };
  section("FAQ additions", proposals.faqAdditions.map((f) => `**${f.question}** → ${f.suggestedAnswer}`));
  section("Menu aliases", proposals.menuAliases.map((a) => `"${a.alias}" → ${a.item}`));
  section("Prompt tweaks", proposals.promptTweaks.map((p) => `${p.change} _(e.g. ${p.example})_`));
  section("QA scenarios", proposals.qaScenarios.map((q) => `**${q.name}**: ${q.turns.join(" / ")} → ${q.expect}`));
  return lines.join("\n");
}
