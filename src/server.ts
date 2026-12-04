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
import { dialEarpiece } from "./earpiece/dial.js";
import { EarpieceHub, playPeak } from "./earpiece/hub.js";
import { isEarRole, type EarRole } from "./earpiece/roles.js";
import { buildEarpieceTwiml, stationQuery } from "./earpiece/twiml.js";
import { renderEarpiece } from "./earpiece/view.js";
import { Kitchen } from "./kitchen/engine.js";
import { loadCharcoalMenu } from "./kitchen/menu.js";
import { planNight, runNight } from "./kitchen/simulate.js";
import { renderKitchen } from "./kitchen/view.js";
import { buildConversationRelayTwiml, buildHandoffTwiml, parseHandoff } from "./voice/twiml.js";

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
  const pass = { kitchen: deps.kitchen ?? new Kitchen(loadCharcoalMenu(), "expo") };
  pass.kitchen.voiceAck = true;
  const earpiece = new EarpieceHub(pass.kitchen, process.env.EXPO_TTS_VOICE?.trim() || "en-US-Neural2-F");
  const app = express();
  app.set("earpiece", earpiece);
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
    res.type("text/xml").send(
      buildEarpieceTwiml({
        wsUrl: `${base.replace(/^http/, "ws")}/earpiece/relay`,
        actionUrl: `${base}/earpiece/voice-done`,
        station,
        voice: earpiece.voiceName,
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
    res.type("html").send(renderEarpiece(earpiece, role));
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
    const result = earpiece.hear(role, text, pass.kitchen.now);
    if (result.command.type === "ack") pass.kitchen.advanceTo(pass.kitchen.now + 30);
    res.json({ reply: result.reply, command: result.command.type });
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
    earpiece.chef("exec", picked.length ? picked : "all", text, pass.kitchen.now);
    res.json({ ok: true });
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
    playPeak(earpiece);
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
