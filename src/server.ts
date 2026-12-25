import express, { type Request, type Response } from "express";
import type { ToolModel } from "./agent/llm.js";
import { renderDesk, renderLocked } from "./dashboard.js";
import type { Env } from "./env.js";
import { approveLead, declineLead } from "./ownerActions.js";
import type { SessionRegistry } from "./registry.js";
import type { Restaurant } from "./restaurant.js";
import { runScenario } from "./simulator/run.js";
import type { SmsSender } from "./sms.js";
import type { Store } from "./store.js";
import { requestBase, validWebhook } from "./voice/signature.js";
import { callRecorder } from "./review/store.js";
import { dialEarpiece } from "./earpiece/dial.js";
import { EarpieceHub, playPeak } from "./earpiece/hub.js";
import { isEarRole, type EarRole } from "./earpiece/roles.js";
import { buildEarpieceTwiml, stationQuery } from "./earpiece/twiml.js";
import { renderEarpiece } from "./earpiece/view.js";
import { Kitchen } from "./kitchen/engine.js";
import { renderPass } from "./pass/view.js";
import { ServiceDesk } from "./pass/service.js";
import { renderPos } from "./pos/view.js";
import { toastAdapter } from "./pos/toastAdapter.js";
import { playServiceRush } from "./demo/rush.js";
import { planNight, runNight } from "./kitchen/simulate.js";
import { renderKitchen } from "./kitchen/view.js";
import { renderDemo } from "./demo/view.js";
import { renderJudge } from "./judge/view.js";
import { saveDemoState } from "./demo/state.js";
import { buildConversationRelayTwiml, buildHandoffTwiml, parseHandoff } from "./voice/twiml.js";
import { expoVoices } from "./voice/voices.js";

export type AppDeps = {
  env: Env;
  restaurant: Restaurant;
  store: Store;
  sms: SmsSender;
  model: ToolModel | null;
  registry: SessionRegistry;
  now?: () => Date;
  kitchen?: Kitchen;
};

export function createApp(deps: AppDeps): express.Express {
  const desk = deps.kitchen ? new ServiceDesk() : new ServiceDesk();
  if (deps.kitchen) {
    deps.kitchen.voiceAck = true;
    deps.kitchen.chefReleaseRequired = true;
    desk.kitchen = deps.kitchen;
    desk.earpiece = new EarpieceHub(deps.kitchen, process.env.EXPO_TTS_VOICE?.trim() || "en-US-Neural2-F");
    desk.pass.bind(deps.kitchen, desk.earpiece.plan.assignments);
    desk.intel.bind(deps.kitchen, desk.earpiece, () => desk.pass.tickets());
  }
  const pass = {
    get kitchen() {
      return desk.kitchen;
    },
    set kitchen(next: Kitchen) {
      next.voiceAck = true;
      next.chefReleaseRequired = true;
      desk.kitchen = next;
      desk.earpiece = new EarpieceHub(next, desk.earpiece.voiceName);
      desk.pass.bind(next, desk.earpiece.plan.assignments);
      desk.intel.bind(next, desk.earpiece, () => desk.pass.tickets());
    },
  };
  const earpiece = {
    get menu() {
      return desk.kitchen.menu;
    },
    get voiceName() {
      return desk.earpiece.voiceName;
    },
    hear: (role: EarRole, text: string) => desk.hear(role, text),
    chef: (from: "exec" | "sous", targets: EarRole[] | "all", text: string, at?: number) => desk.earpiece.chef(from, targets, text, at),
    lineup: (at?: number) => desk.earpiece.lineup(at),
    snapshot: () => desk.earpiece.snapshot(),
    plan: desk.earpiece.plan,
  };
  const app = express();
  app.set("earpiece", desk.earpiece);
  app.set("desk", desk);
  app.set("trust proxy", true);
  app.use(express.urlencoded({ extended: false }));
  app.use(express.json());
  app.use((req, res, next) => {
    if (deps.env.dashboardToken && req.query.token === deps.env.dashboardToken) {
      res.setHeader(
        "Set-Cookie",
        `expo_desk=${encodeURIComponent(deps.env.dashboardToken)}; HttpOnly; SameSite=Lax; Path=/`,
      );
    }
    next();
  });

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      restaurant: deps.restaurant.name,
      provider: deps.model?.provider ?? "local",
      twilioConfigured: deps.sms.configured,
      transferConfigured: Boolean(deps.env.humanTransferNumber),
    });
  });

  app.get("/voice", (_req, res) => {
    res.type("text/plain").send("Twilio should POST /voice. The owner desk is at /.");
  });

  app.post("/voice", (req, res) => {
    const base = requestBase(req, deps.env);
    if (!validWebhook(req, deps.env, `${base}/voice`)) {
      res.status(403).type("text/plain").send("Invalid Twilio signature");
      return;
    }
    const xml = buildConversationRelayTwiml({
      restaurant: deps.restaurant,
      wsUrl: `${base.replace(/^http/, "ws")}/voice/relay`,
      actionUrl: `${base}/voice/relay-action`,
      env: deps.env,
    });
    res.type("text/xml").send(xml);
  });

  app.post("/voice/relay-action", (req, res) => {
    const base = requestBase(req, deps.env);
    if (!validWebhook(req, deps.env, `${base}/voice/relay-action`)) {
      res.status(403).type("text/plain").send("Invalid Twilio signature");
      return;
    }
    const callSid = typeof req.body.CallSid === "string" ? req.body.CallSid : "";
    deps.registry.get(callSid)?.finish();
    const handoff = parseHandoff(req.body.HandoffData);
    const callerId = deps.env.twilioPhoneNumber ?? (typeof req.body.To === "string" ? req.body.To : undefined);
    res.type("text/xml").send(buildHandoffTwiml(handoff, callerId));
  });

  app.get("/kitchen", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    res.type("html").send(renderKitchen(pass.kitchen));
  });

  app.post("/api/kitchen/tickets", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    pass.kitchen.submit({
      tableId: String(req.body.tableId ?? req.body.table ?? "walkup"),
      tableLabel: String(req.body.table ?? "1"),
      wave: Number(req.body.wave ?? pass.kitchen.now),
      at: pass.kitchen.now,
      vip: Boolean(req.body.vip),
      birthday: Boolean(req.body.birthday),
      rush: Boolean(req.body.rush),
      items: items.map((item: { itemId?: string; mods?: string[]; allergy?: string | null }) => ({
        itemId: String(item.itemId ?? ""),
        mods: item.mods ?? [],
        allergy: item.allergy ?? null,
      })),
    });
    res.redirect(303, "/kitchen");
  });

  app.post("/api/kitchen/sample", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    const menu = pass.kitchen.menu;
    pass.kitchen = runNight(menu, planNight(menu, 11), "expo", 150 * 60);
    res.redirect(303, "/kitchen");
  });

  app.post("/api/kitchen/tick", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    pass.kitchen.advanceTo(pass.kitchen.now + 60);
    res.redirect(303, "/kitchen");
  });

  app.post("/earpiece/voice", (req, res) => {
    const base = requestBase(req, deps.env);
    if (!validWebhook(req, deps.env, `${base}/earpiece/voice`)) {
      res.status(403).type("text/plain").send("Invalid Twilio signature");
      return;
    }
    const station = stationQuery(req.query.station);
    const voices = expoVoices(deps.env);
    const stationLanguage = station ? desk.kitchen.menu.stations.find((entry) => entry.id === station)?.language : undefined;
    const spanish = stationLanguage === "es";
    res.type("text/xml").send(
      buildEarpieceTwiml({
        wsUrl: `${base.replace(/^http/, "ws")}/earpiece/relay`,
        actionUrl: `${base}/earpiece/voice-done`,
        station,
        voice: voices.en.voice,
        language: spanish ? "es" : "en",
        tts: spanish ? voices.es : voices.en,
      }),
    );
  });

  app.post("/earpiece/voice-done", (_req, res) => {
    res.type("text/xml").send(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
  });

  app.get(["/earpiece", "/earpiece/:role"], (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    const role = typeof req.params.role === "string" && isEarRole(req.params.role) ? req.params.role : "all";
    res.type("html").send(renderEarpiece(desk.earpiece, role));
  });

  app.get("/api/earpiece/state", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    const snap = earpiece.snapshot();
    const logs = Object.fromEntries(Object.entries(snap.logs).map(([role, lines]) => [role, lines.slice(-30)]));
    res.json({ ...snap, logs, twilio: Boolean(deps.env.twilioAccountSid && deps.env.twilioAuthToken && deps.env.twilioPhoneNumber) });
  });

  app.post("/api/earpiece/hear", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    const role = typeof req.body.role === "string" && isEarRole(req.body.role) ? req.body.role : null;
    const text = typeof req.body.text === "string" ? req.body.text : "";
    if (!role || !text.trim()) {
      res.status(400).json({ error: "Say which station and what they said." });
      return;
    }
    const result = desk.hear(role, text);
    res.json({ reply: result.reply, command: result.command });
  });

  app.post("/api/earpiece/chef", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    const text = typeof req.body.text === "string" ? req.body.text.trim() : "";
    const picked = Array.isArray(req.body.to) ? req.body.to.filter((role: unknown): role is EarRole => typeof role === "string" && isEarRole(role)) : [];
    if (!text) {
      res.status(400).json({ error: "Type the note first." });
      return;
    }
    const spoken = desk.hear("exec", text);
    if (spoken.command === "note" && picked.length) desk.earpiece.chef("exec", picked, text, pass.kitchen.now);
    res.json({ ok: true, reply: spoken.reply, command: spoken.command });
  });

  app.post("/api/earpiece/lineup", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    earpiece.lineup(pass.kitchen.now);
    res.redirect(303, "/earpiece");
  });

  app.post("/api/earpiece/peak", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    playPeak(desk.earpiece);
    res.redirect(303, "/earpiece");
  });

  app.post("/api/earpiece/call", async (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    const station = stationQuery(req.body.station);
    const to = typeof req.body.to === "string" ? req.body.to.trim() : "";
    if (!station || !to) {
      res.status(400).json({ error: "Need a station and a phone number." });
      return;
    }
    try {
      const base = requestBase(req, deps.env);
      const sid = await dialEarpiece(deps.env, to, station, `${base}/earpiece/voice`);
      res.json({ message: `Calling ${to} as ${station}. ${sid}` });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "Call failed." });
    }
  });

  app.get("/api/calls/recent", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    res.set("Cache-Control", "no-store").json({ calls: callRecorder.recent() });
  });

  app.get("/demo", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    res.type("html").send(renderDemo());
  });

  app.post("/api/demo/reset", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    desk.reset();
    const persisted = saveDemoState(desk, { reset: true });
    res.json({ ok: true, reset: true, persisted, snapshot: desk.pass.snapshot() });
  });

  app.get("/judge", (_req, res) => {
    res.set("Cache-Control", "no-store").type("html").send(renderJudge());
  });

  app.get("/api/judge/state", (_req, res) => {
    res.set("Cache-Control", "no-store").json(judgeState(desk));
  });

  app.get("/api/judge/stream", (req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const send = () => res.write(`data: ${JSON.stringify(judgeState(desk))}\n\n`);
    send();
    const timer = setInterval(send, 1000);
    req.on("close", () => clearInterval(timer));
  });

  app.get("/pass", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    res.type("html").send(renderPass());
  });

  app.get("/pass/stream", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).end();
      return;
    }
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    const send = () => res.write(`data: ${JSON.stringify(desk.pass.snapshot())}\n\n`);
    send();
    const timer = setInterval(send, 1000);
    req.on("close", () => clearInterval(timer));
  });

  app.get("/pos", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    res.type("html").send(renderPos(desk.kitchen.menu));
  });

  app.post("/api/pos/orders", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    try {
      const order = toastAdapter.parse(req.body);
      const openDuplicate =
        order.source !== "takeout" &&
        desk.pass.snapshot().tickets.some((ticket) => ticket.source !== "takeout" && String(ticket.table) === String(order.table));
      if (openDuplicate) {
        res.json({ ok: true, duplicate: true, table: order.table, message: `Table ${order.table} is already open on the pass.`, simulator: true });
        return;
      }
      const number = desk.acceptPos(order);
      res.json({ ok: true, number, simulator: true });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "Bad order." });
    }
  });

  app.post("/api/pass/clear", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    const table = String(req.body?.table ?? "").trim();
    const course = String(req.body?.course ?? "app").trim();
    if (!table) {
      res.status(400).json({ error: "Need a table." });
      return;
    }
    res.json({ ok: true, cleared: desk.clearCourse(table, course) });
  });

  app.post("/api/pass/hold", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    const table = String(req.body?.table ?? "").trim();
    const text = String(req.body?.text ?? `Hold table ${table}, still on apps.`).trim();
    if (!table) {
      res.status(400).json({ error: "Need a table." });
      return;
    }
    res.json({ ok: true, stations: desk.hold(table, text) });
  });

  app.post("/api/kitchen/command", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    const text = String(req.body?.text ?? "").trim();
    if (!text) {
      res.status(400).json({ error: "Need a command." });
      return;
    }
    res.json(desk.command("chef", text));
  });

  app.get("/api/kitchen/report", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    res.json(desk.intel.report());
  });

  app.post("/api/kitchen/interrupt", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    desk.intel.interrupt();
    res.json({ ok: true, interrupted: true });
  });

  app.post("/api/kitchen/recover", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    res.json(desk.intel.recover());
  });

  app.post("/api/demo/service", async (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).json({ error: "locked" });
      return;
    }
    const rush = await playServiceRush(desk);
    res.json({ ok: true, snapshot: rush.snapshot, transcript: rush.transcript });
  });

  app.get(["/", "/owner"], (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    res.type("html").send(render(req, deps));
  });

  app.post("/owner/sample-calls", async (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    if (!deps.env.demoRoutes) {
      res.status(404).type("text/plain").send("Sample calls are turned off.");
      return;
    }
    try {
      const now = deps.now?.() ?? new Date();
      await runScenario("reservation", {
        restaurant: deps.restaurant,
        store: deps.store,
        now,
        model: null,
        transferNumber: deps.env.humanTransferNumber,
      });
      await runScenario("catering", {
        restaurant: deps.restaurant,
        store: deps.store,
        now,
        model: null,
        transferNumber: deps.env.humanTransferNumber,
      });
      back(res, deps, "sample");
    } catch (error) {
      console.error("Sample calls failed", error instanceof Error ? error.message : error);
      back(res, deps, "sample_failed");
    }
  });

  app.post("/owner/leads/:id/approve", async (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    const result = await approveLead(deps.store, deps.sms, req.params.id, deps.now?.() ?? new Date());
    back(res, deps, result.ok ? "sent" : result.error);
  });

  app.post("/owner/leads/:id/decline", (req, res) => {
    if (!allowed(req, deps)) {
      res.status(401).send(renderLocked());
      return;
    }
    const result = declineLead(deps.store, req.params.id, deps.now?.() ?? new Date());
    back(res, deps, result.ok ? "declined" : result.error);
  });

  return app;
}

/** Public, read-only kitchen view for judges: tickets, courses, allergy status, station feed. No caller PII. */
function judgeState(desk: ServiceDesk): Record<string, unknown> {
  const pass = desk.pass.snapshot();
  const logs = desk.earpiece.logs as Record<string, Array<{ at: number; text: string; kind: string }>>;
  const ears = Object.fromEntries(
    ["grill", "saute", "cold"].map((role) => [role, (logs[role] ?? []).slice(-12).map((line) => ({ at: line.at, text: stripPhones(line.text), kind: line.kind }))]),
  );
  return {
    pass: {
      ...pass,
      tickets: pass.tickets.map((ticket) => ({
        ...ticket,
        table: stripPhones(ticket.table),
        pickup: ticket.pickup ? stripPhones(ticket.pickup) : null,
        items: ticket.items.map((item) => ({ ...item, name: stripPhones(item.name) })),
      })),
    },
    ears,
  };
}

function stripPhones(text: string): string {
  return text.replace(/\+?\d[\d\s().-]{6,}\d/g, "[number]");
}

function render(req: Request, deps: AppDeps): string {
  const snapshot = deps.store.snapshot();
  const notice = typeof req.query.notice === "string" ? req.query.notice : null;
  return renderDesk({
    restaurant: deps.restaurant,
    leads: snapshot.leads,
    reservations: snapshot.reservations,
    orders: snapshot.orders,
    calls: snapshot.calls,
    messages: snapshot.messages.length,
    smsConfigured: deps.sms.configured,
    demoRoutes: deps.env.demoRoutes,
    token: deps.env.dashboardToken,
    notice,
    providerLabel: deps.model ? `Live model: ${deps.model.provider}` : "Built-in host",
  });
}

function allowed(req: Request, deps: AppDeps): boolean {
  if (!deps.env.dashboardToken) return true;
  const bodyToken = req.body && typeof req.body === "object" && "token" in req.body ? String(req.body.token) : "";
  const provided = [typeof req.query.token === "string" ? req.query.token : "", bodyToken, req.get("x-expo-token") ?? "", readCookie(req, "expo_desk") ?? ""];
  return provided.includes(deps.env.dashboardToken);
}

function back(res: Response, deps: AppDeps, notice: string): void {
  const token = deps.env.dashboardToken ? `&token=${encodeURIComponent(deps.env.dashboardToken)}` : "";
  res.redirect(303, `/?notice=${encodeURIComponent(notice)}${token}`);
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}
