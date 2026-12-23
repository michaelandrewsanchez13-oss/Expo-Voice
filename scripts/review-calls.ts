/**
 * Elena call review: deterministic rule checks + optional Gemini batch proposals.
 *
 *   npm run review:calls -- --url https://expo-voice.onrender.com     (needs DASHBOARD_TOKEN)
 *   npm run review:calls -- --file /tmp/render-calls.log             (TURN / CALL_END log lines)
 *   options: --no-llm, --out <dir>
 */
import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadRestaurant } from "../src/restaurant.js";
import { gradeCalls, parseLogCalls, renderReport, type Proposals } from "../src/review/grader.js";
import type { ReviewCall } from "../src/review/store.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function loadCalls(): Promise<ReviewCall[]> {
  const file = arg("--file");
  if (file) return parseLogCalls(readFileSync(file, "utf8"));
  const url = arg("--url");
  if (!url) throw new Error("Pass --url <base> or --file <log path>");
  const token = process.env.DASHBOARD_TOKEN?.trim();
  if (!token) throw new Error("DASHBOARD_TOKEN is required for --url");
  const res = await fetch(`${url.replace(/\/$/, "")}/api/calls/recent`, { headers: { "x-expo-token": token } });
  if (!res.ok) throw new Error(`/api/calls/recent returned HTTP ${res.status}`);
  const body = (await res.json()) as { calls?: ReviewCall[] };
  return body.calls ?? [];
}

async function synthesize(calls: ReviewCall[], flags: ReturnType<typeof gradeCalls>): Promise<{ proposals: Proposals | null; note?: string }> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (process.argv.includes("--no-llm")) return { proposals: null, note: "LLM synthesis skipped (--no-llm)." };
  if (!key) return { proposals: null, note: "LLM synthesis skipped (GEMINI_API_KEY not set)." };
  const restaurant = loadRestaurant(process.env.RESTAURANT_CONFIG ?? "restaurants/charcoal-service.yaml");
  const menu = restaurant.menu.map((m) => `${m.name} ($${m.price})${m.order?.phrases?.length ? ` aliases: ${m.order.phrases.join(", ")}` : ""}`).join("\n");
  const transcripts = calls
    .map((c) => `Call ${c.callTag}:\n` + c.turns.filter((t) => t.replied || !t.ignoredFiller).map((t) => `  Caller: ${t.heard}\n  Elena: ${t.replied}`).join("\n"))
    .join("\n\n");
  const prompt = [
    "You review phone calls handled by Elena, the AI phone host at Charcoal Bar.",
    "Restaurant rules: no unsolicited upsells or 'anything else' offers; takeout is sent to the kitchen without asking permission; takeout pickup is always 15 to 30 minutes; use plain English skewer names.",
    "Current menu:",
    menu,
    "",
    "Call transcripts:",
    transcripts,
    "",
    "Deterministic flags:",
    JSON.stringify(flags),
    "",
    'Return ONLY JSON: {"faqAdditions":[{"question":"","suggestedAnswer":""}],"menuAliases":[{"alias":"","item":""}],"promptTweaks":[{"change":"","example":""}],"qaScenarios":[{"name":"","turns":[""],"expect":""}]}.',
    "Only propose things supported by the transcripts. Do not invent menu items or prices. Keep each item short.",
  ].join("\n");
  const model = process.env.REVIEW_GEMINI_MODEL ?? "gemini-flash-lite-latest";
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content: prompt }],
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) return { proposals: null, note: `LLM synthesis failed (HTTP ${res.status}).` };
  const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = body.choices?.[0]?.message?.content ?? "";
  try {
    const parsed = JSON.parse(text.replace(/^```json\s*|\s*```$/g, "")) as Partial<Proposals>;
    return {
      proposals: {
        faqAdditions: parsed.faqAdditions ?? [],
        menuAliases: parsed.menuAliases ?? [],
        promptTweaks: parsed.promptTweaks ?? [],
        qaScenarios: parsed.qaScenarios ?? [],
      },
    };
  } catch {
    return { proposals: null, note: "LLM synthesis returned invalid JSON." };
  }
}

async function main(): Promise<void> {
  const calls = await loadCalls();
  const flags = gradeCalls(calls);
  const { proposals, note } = await synthesize(calls, flags);
  const report = renderReport(calls, flags, proposals, note);
  console.log(report);
  const out = arg("--out");
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, "review.md"), report);
    writeFileSync(path.join(out, "review.json"), JSON.stringify({ calls, flags, proposals }, null, 2));
    console.error(`Wrote ${path.join(out, "review.md")} and review.json`);
  }
}

main().catch((e) => {
  console.error("review:calls failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
