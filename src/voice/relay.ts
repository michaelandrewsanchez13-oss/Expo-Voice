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

export type RelayDeps = {
  env: Env;
  restaurant: Restaurant;
  store: Store;
  model: ToolModel | null;
  registry: SessionRegistry;
  kitchen?: KitchenNotifier | null;
  expo?: { accept(order: CanonicalOrder): void } | null;
  now?: () => Date;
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
  mountWebSocket(server, "/voice/relay", wss);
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
  let session: CallSession | null = null;
  let generation = 0;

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
        console.log("ConversationRelay prompt", {
          callSid: session.callSid,
          lang: message.lang ?? "unknown",
          chars: text.length,
        });
        await respond(text, message.lang);
      }
      return;
    }
    if (message.type === "error") console.error("ConversationRelay error", message.description ?? "");
  }

  async function respond(text: string, detected?: string): Promise<void> {
    const current = session;
    if (!current) return;
    const startedAt = Date.now();
    const switched = current.noteLanguage(text, detected);
    if (switched && socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ type: "language", ttsLanguage: switched === "es" ? "es-US" : "en-US" }));
    }
    const mine = ++generation;
    const speaker = new TwilioSpeaker((payload) => {
      if (mine !== generation || socket.readyState !== socket.OPEN) return;
      socket.send(JSON.stringify(payload));
    });
    const result = await current.say(text, (chunk) => speaker.push(chunk));
    if (mine !== generation || result.aborted) {
      speaker.cancel();
      return;
    }
    speaker.finish(result.text, result.streamed);
    console.log("ConversationRelay reply sent", {
      callSid: current.callSid,
      streamed: result.streamed,
      ms: Date.now() - startedAt,
      chars: result.text.length,
    });
    if (!result.handoff || socket.readyState !== socket.OPEN) return;
    await delay(playbackWaitMs(result.text));
    if (mine !== generation || socket.readyState !== socket.OPEN) return;
    socket.send(JSON.stringify({ type: "end", handoffData: JSON.stringify(result.handoff) }));
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
