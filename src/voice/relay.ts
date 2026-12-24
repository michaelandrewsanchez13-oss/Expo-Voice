import { normalizeTtsLanguage } from "./language.js";
import type { Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { CallSession } from "../agent/session.js";
import type { ToolModel } from "../agent/llm.js";
import type { Env } from "../env.js";
import type { SessionRegistry } from "../registry.js";
import type { Restaurant } from "../restaurant.js";
import type { Store } from "../store.js";
import type { KitchenNotifier } from "../ordering/kitchen.js";
import type { CanonicalOrder } from "../pos/order.js";
import { TwilioSpeaker, playbackWaitMs } from "./speaker.js";
import { validSocket } from "./signature.js";
import { mountWebSocket } from "./wsRouter.js";
import { callRecorder, type CallRecorder } from "../review/store.js";

export type RelayDeps = {
  env: Env;
  restaurant: Restaurant;
  store: Store;
  model: ToolModel | null;
  registry: SessionRegistry;
  kitchen?: KitchenNotifier | null;
  expo?: { accept(order: CanonicalOrder): void } | null;
  now?: () => Date;
  recorder?: CallRecorder;
};

type RelayMessage = {
  type?: string;
  callSid?: string;
  from?: string;
  to?: string;
  connectionType?: string;
  voicePrompt?: string;
  lang?: string;
  last?: boolean;
  digit?: string;
  utteranceUntilInterrupt?: string;
  description?: string;
};

export function attachRelay(server: Server, deps: RelayDeps): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });
  mountWebSocket(server, "/voice/relay", wss, (request) => validSocket(request, deps.env));
  wss.on("connection", (socket, request) => {
    if (!validSocket(request, deps.env)) {
      console.error("ConversationRelay rejected connection: invalid signature", { path: request.url ?? "" });
      socket.close(1008, "invalid signature");
      return;
    }
    console.log("ConversationRelay connected", { path: request.url ?? "/voice/relay" });
    bindSocket(socket, deps);
  });
  return wss;
}

function bindSocket(socket: WebSocket, deps: RelayDeps): void {
  const recorder = deps.recorder ?? callRecorder;
  const record = (entry: Record<string, unknown>) => {
    logTurn(entry);
    const tag = String(entry.call ?? "none");
    recorder.turn(tag, {
      turn: Number(entry.turn ?? 0),
      heard: String(entry.heard ?? ""),
      replied: String(entry.replied ?? ""),
      ms: Number(entry.ms ?? 0),
      tools: Array.isArray(entry.tools) ? (entry.tools as string[]) : [],
      ...(typeof entry.provider === "string" ? { provider: entry.provider } : {}),
      ...(typeof entry.streamed === "boolean" ? { streamed: entry.streamed } : {}),
      ...(entry.queued ? { queued: true } : {}),
      ...(entry.ignoredFiller ? { ignoredFiller: true } : {}),
      ...(entry.interrupted ? { interrupted: true } : {}),
      ...(entry.fallback ? { fallback: true } : {}),
    });
  };
  let session: CallSession | null = null;
  let generation = 0;
  let turnInFlight = false;
  let speechStarted = false;
  let queued: { text: string; lang?: string } | null = null;
  let turnNumber = 0;

  socket.on("message", (raw) => {
    void handleMessage(String(raw)).catch((error) => {
      console.error("ConversationRelay message failed", error instanceof Error ? error.message : error);
    });
  });
  socket.on("error", (error) => {
    console.error("ConversationRelay socket error", error instanceof Error ? error.message : error);
  });
  socket.on("close", (code, reason) => {
    console.log("ConversationRelay closed", {
      callSid: session?.callSid ?? "none",
      code,
      reason: reason.toString() || undefined,
    });
    if (session) {
      const summary = recorder.end(callTag(session.callSid));
      if (summary) console.log(`CALL_END ${JSON.stringify(summary)}`);
    }
    session?.finish();
  });

  async function handleMessage(raw: string): Promise<void> {
    const message = JSON.parse(raw) as RelayMessage;
    if (message.type === "setup") {
      const callSid = message.callSid || `CA${Date.now()}`;
      const existing = deps.registry.get(callSid);
      if (existing && message.connectionType === "reconnect") {
        session = existing;
        console.log("ConversationRelay setup reconnected", { callSid });
        return;
      }
      session = new CallSession({
        restaurant: deps.restaurant,
        store: deps.store,
        model: deps.model,
        now: deps.now?.() ?? new Date(),
        callSid,
        from: message.from || "unknown",
        to: message.to || deps.env.twilioPhoneNumber || deps.restaurant.name,
        transferNumber: deps.env.humanTransferNumber,
        source: "phone",
        kitchen: deps.kitchen ?? null,
        expo: deps.expo ?? null,
      });
      deps.registry.set(callSid, session);
      console.log("ConversationRelay setup ready", { callSid, provider: deps.model?.provider ?? "local" });
      if (message.connectionType !== "reconnect") recorder.start(callTag(callSid));
      return;
    }
    if (!session) return;
    if (message.type === "interrupt") {
      generation += 1;
      session.interrupt(message.utteranceUntilInterrupt ?? "");
      return;
    }
    if (message.type === "dtmf" && message.digit === "0") {
      await respond("0");
      return;
    }
    if (message.type === "prompt") {
      if (message.last === false) return;
      const text = message.voicePrompt?.trim() ?? "";
      if (text) {
        await onPrompt(text, message.lang);
      }
      return;
    }
    if (message.type === "error") console.error("ConversationRelay error", message.description ?? "");
  }

  // Serialize caller turns. A prompt that lands while a reply is still being prepared
  // (no TTS sent yet) must not cancel it: short filler/noise ("hello?", "yeah") is dropped,
  // and a real follow-up is queued and answered right after the current reply is sent.
  async function onPrompt(text: string, lang?: string): Promise<void> {
    if (turnInFlight && !speechStarted) {
      if (isFiller(text)) {
        record({ call: callTag(session?.callSid), turn: turnNumber, heard: text, replied: "", ms: 0, tools: [], ignoredFiller: true });
        return;
      }
      queued = queued ? { text: `${queued.text} ${text}`, lang: lang ?? queued.lang } : { text, lang };
      record({ call: callTag(session?.callSid), turn: turnNumber, heard: text, replied: "", ms: 0, tools: [], queued: true });
      return;
    }
    await respond(text, lang);
    while (queued && socket.readyState === socket.OPEN) {
      const next = queued;
      queued = null;
      await respond(next.text, next.lang, { queued: true });
    }
  }

  async function respond(text: string, detected?: string, flags: { queued?: boolean } = {}): Promise<void> {
    const current = session;
    if (!current) return;
    const startedAt = Date.now();
    const traceStart = current.toolTrace.length;
    const fallbackStart = current.fallbackCount;
    const turn = ++turnNumber;
    const switched = current.noteLanguage(text, detected);
    if (switched && socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ type: "language", ttsLanguage: normalizeTtsLanguage(switched, "en-US") }));
    }
    const mine = ++generation;
    turnInFlight = true;
    speechStarted = false;
    const speaker = new TwilioSpeaker((payload) => {
      if (mine !== generation || socket.readyState !== socket.OPEN) return;
      speechStarted = true;
      socket.send(JSON.stringify(payload));
    });
    let result: Awaited<ReturnType<CallSession["say"]>>;
    try {
      result = await current.say(text, (chunk) => speaker.push(chunk));
    } finally {
      if (mine === generation) turnInFlight = false;
    }
    const tools = current.toolTrace.slice(traceStart).map((entry) => entry.name);
    if (mine !== generation || result.aborted) {
      speaker.cancel();
      record({ call: callTag(current.callSid), turn, heard: text, replied: result.text, ms: Date.now() - startedAt, tools, interrupted: true, fallback: current.fallbackCount > fallbackStart });
      return;
    }
    speaker.finish(result.text, result.streamed);
    record({
      call: callTag(current.callSid),
      turn,
      heard: text,
      replied: result.text,
      ms: Date.now() - startedAt,
      tools,
      provider: deps.model?.provider ?? "local",
      streamed: result.streamed,
      queued: Boolean(flags.queued),
      fallback: current.fallbackCount > fallbackStart,
    });
    if (!result.handoff || socket.readyState !== socket.OPEN) return;
    await delay(playbackWaitMs(result.text));
    if (mine !== generation || socket.readyState !== socket.OPEN) return;
    socket.send(JSON.stringify({ type: "end", handoffData: JSON.stringify(result.handoff) }));
  }
}

function callTag(callSid: string | undefined): string {
  return callSid ? callSid.slice(0, 8) : "none";
}

function logTurn(entry: Record<string, unknown>): void {
  console.log(`TURN ${JSON.stringify(entry)}`);
}


const FILLER = /^(hello|hi|hey|yeah|yep|ok|okay|uh|um|hmm|huh|you there|are you there|still there)\??$/i;

export function isFiller(text: string): boolean {
  const trimmed = text.trim().replace(/[.!,]+$/g, "");
  if (!trimmed || /\d/.test(trimmed)) return false;
  return trimmed.length <= 12 && FILLER.test(trimmed);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
