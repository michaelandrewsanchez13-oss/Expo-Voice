/**
 * Live QA harness: speaks to Elena over the ConversationRelay WebSocket exactly as Twilio does
 * (setup + prompt frames) and checks replies, latency, upsells, and confirmations.
 *
 * Usage: npm run qa:live [-- wss://host/voice/relay]
 * Env: QA_WS_URL (default wss://expo-voice.onrender.com/voice/relay), QA_BASE_URL (for /voice/relay-action cleanup),
 *      TWILIO_AUTH_TOKEN (only needed if the server enforces the Twilio WebSocket signature).
 *
 * NOTE: this hits the live deployment. Test callers are named "QA Test ..." and every QA call is
 * ended through /voice/relay-action afterwards so its kitchen ticket is cleared from the pass.
 */
import { createHmac, randomBytes } from "node:crypto";
import WebSocket from "ws";

const wsUrl = process.argv[2] ?? process.env.QA_WS_URL ?? "wss://expo-voice.onrender.com/voice/relay";
const baseUrl = (process.env.QA_BASE_URL ?? wsUrl.replace(/^ws/, "http").replace(/\/voice\/relay.*$/, "")).replace(/\/$/, "");
const TURN_TIMEOUT_MS = 15_000;
const SLOW_MS = 2500;
const UPSELL = /\b(appetizers?|edamame|anything else|would you like to add|fries)\b/i;

type Turn = {
  scenario: string;
  said: string;
  replied: string;
  ms: number;
  checks: string[];
  pass: boolean;
  action?: boolean;
  fillerDuring?: boolean;
};

type Step = {
  say: string;
  fillerAfterMs?: number;
  action?: boolean;
  expect?: RegExp;
  label?: string;
};

function sign(url: string): Record<string, string> {
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  if (!token) return {};
  return { "X-Twilio-Signature": createHmac("sha1", token).update(url).digest("base64") };
}

class QaCall {
  readonly callSid = `CAQA${randomBytes(14).toString("hex")}`;
  private ws!: WebSocket;
  private buffer = "";
  private pending: { resolve: (text: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout } | null = null;
  errors: string[] = [];
  closed = false;

  async open(): Promise<void> {
    this.ws = new WebSocket(wsUrl, { headers: sign(wsUrl) });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WebSocket open timeout")), 10_000);
      this.ws.on("open", () => {
        clearTimeout(timer);
        resolve();
      });
      this.ws.on("unexpected-response", (_req, res) => {
        clearTimeout(timer);
        reject(new Error(`WebSocket handshake failed: HTTP ${res.statusCode}`));
      });
      this.ws.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    this.ws.on("message", (raw) => {
      let msg: { type?: string; token?: string; last?: boolean; description?: string };
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.type === "error") this.errors.push(msg.description ?? "error");
      if (msg.type !== "text") return;
      this.buffer += msg.token ?? "";
      if (msg.last && this.pending) {
        const p = this.pending;
        this.pending = null;
        clearTimeout(p.timer);
        const text = this.buffer.trim();
        this.buffer = "";
        p.resolve(text);
      }
    });
    this.ws.on("close", (code, reason) => {
      this.closed = true;
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        clearTimeout(p.timer);
        p.reject(new Error(`WebSocket closed (${code} ${reason.toString()})`));
      }
    });
    this.ws.send(
      JSON.stringify({
        type: "setup",
        sessionId: `VXQA${randomBytes(6).toString("hex")}`,
        callSid: this.callSid,
        from: "QA Test caller",
        to: "QA Test line",
        direction: "inbound",
        callType: "PSTN",
        customParameters: { restaurantId: "charcoal-bar" },
      }),
    );
  }

  prompt(text: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null;
        reject(new Error(`timeout after ${TURN_TIMEOUT_MS}ms`));
      }, TURN_TIMEOUT_MS);
      this.pending = { resolve, reject, timer };
      this.ws.send(JSON.stringify({ type: "prompt", voicePrompt: text, lang: "en-US", last: true }));
    });
  }

  sendRaw(frame: Record<string, unknown>): void {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(frame));
  }

  async close(): Promise<void> {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
    // Tell the server the call ended, as Twilio does via <Connect action>, so QA tickets leave the pass.
    const actionUrl = `${baseUrl}/voice/relay-action`;
    const params = { CallSid: this.callSid, SessionStatus: "completed" };
    const token = process.env.TWILIO_AUTH_TOKEN?.trim();
    const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
    if (token) {
      const data = actionUrl + Object.keys(params).sort().map((k) => k + params[k as keyof typeof params]).join("");
      headers["X-Twilio-Signature"] = createHmac("sha1", token).update(data).digest("base64");
    }
    try {
      const res = await fetch(actionUrl, { method: "POST", headers, body: new URLSearchParams(params).toString() });
      console.log(`  cleanup ${this.callSid.slice(0, 8)}: relay-action HTTP ${res.status}`);
    } catch (e) {
      console.log(`  cleanup failed: ${e instanceof Error ? e.message : e}`);
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function tomorrowLabel(): string {
  const d = new Date(Date.now() + 24 * 3600 * 1000);
  return d.toLocaleDateString("en-US", { weekday: "long", timeZone: "America/Los_Angeles" });
}

async function runScenario(name: string, steps: Step[], turns: Turn[]): Promise<QaCall> {
  const call = new QaCall();
  try {
    await call.open();
  } catch (e) {
    turns.push({ scenario: name, said: "(connect)", replied: e instanceof Error ? e.message : String(e), ms: 0, checks: ["connect"], pass: false });
    return call;
  }
  for (const step of steps) {
    const t0 = Date.now();
    let replied = "";
    let error = "";
    try {
      const reply = call.prompt(step.say);
      if (step.fillerAfterMs != null) {
        await sleep(step.fillerAfterMs);
        call.sendRaw({ type: "prompt", voicePrompt: "hello?", lang: "en-US", last: true });
      }
      replied = await reply;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    const ms = Date.now() - t0;
    const checks: string[] = [];
    let pass = true;
    if (error) {
      checks.push(`ERROR ${error}`);
      pass = false;
    }
    if (!error && !replied) {
      checks.push("empty reply");
      pass = false;
    }
    const upsell = replied.match(UPSELL);
    if (upsell) {
      checks.push(`upsell "${upsell[0]}"`);
      pass = false;
    }
    if (!step.action && ms > SLOW_MS) {
      checks.push(`slow >${SLOW_MS}ms`);
      pass = false;
    }
    if (step.expect) {
      if (step.expect.test(replied)) checks.push(step.label ?? "expected text");
      else {
        checks.push(`missing ${step.label ?? step.expect}`);
        pass = false;
      }
    }
    if (step.fillerAfterMs != null) checks.push("filler sent mid-turn");
    if (pass && !checks.length) checks.push("ok");
    turns.push({ scenario: name, said: step.say, replied: error ? `(${error})` : replied, ms, checks, pass, action: step.action, fillerDuring: step.fillerAfterMs != null });
    if (call.closed) break;
  }
  if (call.errors.length) {
    turns.push({ scenario: name, said: "(relay errors)", replied: call.errors.join("; "), ms: 0, checks: ["relay error"], pass: false });
  }
  await call.close();
  return call;
}

function printTable(turns: Turn[]): void {
  const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s).replace(/\s+/g, " ");
  const rows = turns.map((t) => [t.scenario, clip(t.said, 44), clip(t.replied, 90), String(t.ms), t.pass ? "PASS" : "FAIL", t.checks.join(", ")]);
  const head = ["Scenario", "Caller said", "Elena replied", "ms", "Result", "Checks"];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r: string[]) => r.map((c, i) => c.padEnd(widths[i])).join(" | ");
  console.log(line(head));
  console.log(widths.map((w) => "-".repeat(w)).join("-+-"));
  for (const r of rows) console.log(line(r));
}

async function main(): Promise<void> {
  console.log(`QA live call harness -> ${wsUrl} (QA Test callers; tickets cleared after each scenario)`);
  const turns: Turn[] = [];
  const day = tomorrowLabel();

  await runScenario(
    "A menu/hours",
    [
      { say: "Does the smashed cucumber have sesame?", expect: /sesame/i, label: "mentions sesame" },
      { say: "What time do you close on Friday, and where do you park?", expect: /9:30|nine thirty/i, label: "closing time" },
    ],
    turns,
  );

  await runScenario(
    "B reservation",
    [
      { say: `I'd like to reserve a table for 8 tomorrow, ${day}, at 6:30 PM.` },
      { say: "The name is QA Test Reservation, and the phone number is 555-0100." },
      { say: "Yes, that's correct.", action: true },
      { say: "Yes, please book it.", action: true },
      { say: "555-0100.", action: true },
    ],
    turns,
  );

  await runScenario(
    "C takeout+allergy+filler",
    [
      { say: "I'd like to place a takeout order." },
      { say: "One karaage please. I have a sesame allergy.", fillerAfterMs: 300 },
      { say: "My name is QA Test Takeout.", action: true },
    ],
    turns,
  );

  // Confirmation checks across each scenario's replies.
  const bText = turns.filter((t) => t.scenario === "B reservation").map((t) => t.replied).join(" ");
  const cText = turns.filter((t) => t.scenario === "C takeout+allergy+filler").map((t) => t.replied).join(" ");
  const bOk = /confirm|booked|reservation is|all set|see you/i.test(bText) && !/sorry|couldn't|can't/i.test(bText.split(/confirm|booked/i)[1] ?? "");
  const cOk = /\b[A-Z]{2}-[A-Z0-9]{4}\b/.test(cText);
  const cWindow = /15 (to|-|–) 30 minutes|fifteen to thirty minutes/i.test(cText);
  const cNoAsk = !/what time|pickup time|shall i (send|submit|place)|is that correct|send (this|it) to the kitchen\?/i.test(cText);
  const fillerTurn = turns.find((t) => t.fillerDuring);
  const fillerOk = Boolean(fillerTurn && fillerTurn.replied && !/^\(/.test(fillerTurn.replied));

  console.log("");
  printTable(turns);
  const failed = turns.filter((t) => !t.pass).length;
  console.log("");
  console.log(`Turns: ${turns.length}, failed checks: ${failed}`);
  console.log(`Reservation confirmed: ${bOk ? "PASS" : "FAIL"}`);
  console.log(`Takeout confirmed: ${cOk ? "PASS" : "FAIL"}`);
  console.log(`Takeout quoted 15 to 30 minutes: ${cWindow ? "PASS" : "FAIL"}`);
  console.log(`Takeout never asked pickup time or permission: ${cNoAsk ? "PASS" : "FAIL"}`);
  console.log(`Reply survived "hello?" filler mid-turn: ${fillerOk ? "PASS" : "FAIL"}`);
  const ok = failed === 0 && bOk && cOk && cWindow && cNoAsk && fillerOk;
  console.log(`OVERALL: ${ok ? "PASS" : "FAIL"}`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error("QA harness crashed", e instanceof Error ? e.message : e);
  process.exit(1);
});
