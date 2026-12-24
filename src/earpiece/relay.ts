import type { Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import type { Env } from "../env.js";
import { validSocket } from "../voice/signature.js";
import { mountWebSocket } from "../voice/wsRouter.js";
import type { EarpieceHub } from "./hub.js";
import { isEarRole, type EarRole } from "./roles.js";

type RelayMessage = {
  type?: string;
  voicePrompt?: string;
  last?: boolean;
  customParameters?: { station?: string };
};

/** One ConversationRelay socket per earbud. Text is sent only to that station's sockets. */
export function attachEarpiece(server: Server, hub: EarpieceHub | (() => EarpieceHub), env: Env): WebSocketServer {
  const current = () => (typeof hub === "function" ? hub() : hub);
  const wss = new WebSocketServer({ noServer: true });
  mountWebSocket(server, "/earpiece/relay", wss, (request) => validSocket(request, env));
  wss.on("connection", (socket, request) => {
    if (!validSocket(request, env)) {
      console.error("Earpiece relay rejected connection: invalid signature");
      socket.close(1008, "invalid signature");
      return;
    }
    bindEar(socket, current());
  });
  return wss;
}

function bindEar(socket: WebSocket, hub: EarpieceHub): void {
  let role: EarRole | null = null;
  const speak = (text: string, interruptible: boolean) => {
    if (socket.readyState !== socket.OPEN) return;
    socket.send(JSON.stringify({ type: "text", token: text, last: true, interruptible }));
  };

  socket.on("message", (raw) => {
    let message: RelayMessage;
    try {
      message = JSON.parse(String(raw)) as RelayMessage;
    } catch {
      return;
    }
    if (message.type === "setup") {
      const named = message.customParameters?.station;
      const mapped = named === "chef" ? "exec" : named;
      if (mapped && isEarRole(mapped)) {
        role = mapped;
        hub.connect(role, speak);
      }
      return;
    }
    if (message.type === "prompt" && message.last !== false) {
      const text = message.voicePrompt?.trim() ?? "";
      if (!text) return;
      if (!role) {
        const picked = text.toLowerCase().replace(/[^a-z]/g, "");
        const mapped = picked === "chef" ? "exec" : picked;
        if (isEarRole(mapped)) {
          role = mapped;
          hub.connect(role, speak);
          speak(`${role === "exec" ? "Chef" : role}, you're on. Say heard when you copy.`, true);
        } else {
          speak("Say konro, fry, wok, cold, pastry, bar, pass, sous, or chef.", true);
        }
        return;
      }
      const result = hub.hear(role, text);
      speak(result.reply, true);
    }
  });

  socket.on("close", () => {
    if (role) hub.disconnect(role, speak);
  });
}
