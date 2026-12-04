import { afterEach, describe, expect, it } from "vitest";
import type { Express } from "express";
import { loadEnv } from "../src/env.js";
import { approveLead, declineLead } from "../src/ownerActions.js";
import { SessionRegistry } from "../src/registry.js";
import { createApp } from "../src/server.js";
import { recordingSender, type SmsSender } from "../src/sms.js";
import { Store } from "../src/store.js";
import { runScenario } from "../src/simulator/run.js";
import { buildHandoffTwiml } from "../src/voice/twiml.js";
import { NOW, restaurant } from "./helpers.js";

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (closers.length) {
    const close = closers.pop();
    if (close) await close();
  }
});

describe("owner desk", () => {
  it("sends the drafted text once when the owner approves", async () => {
    const place = restaurant();
    const store = Store.memory();
    const sms = recordingSender();
    await runScenario("catering", { restaurant: place, store, now: NOW });
    const lead = store.leads[0];
    const approved = await approveLead(store, sms, lead.id, NOW);
    expect(approved.ok).toBe(true);
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0].to).toBe(lead.contactPhone);
    expect(sms.sent[0].body).toBe(lead.followUpText);
    expect(store.getLead(lead.id)?.status).toBe("approved_sent");
    const again = await approveLead(store, sms, lead.id, NOW);
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error).toBe("already_sent");
    expect(sms.sent).toHaveLength(1);
  });

  it("declines without sending and keeps a pending lead when Twilio is missing", async () => {
    const place = restaurant();
    const store = Store.memory();
    await runScenario("catering", { restaurant: place, store, now: NOW });
    const lead = store.leads[0];
    const unconfigured: SmsSender = { configured: false, async send() { throw new Error("no twilio"); } };
    const blocked = await approveLead(store, unconfigured, lead.id, NOW);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error).toBe("sms_not_configured");
    expect(store.getLead(lead.id)?.status).toBe("pending_owner_approval");
    const declined = declineLead(store, lead.id, NOW);
    expect(declined.ok).toBe(true);
    expect(store.getLead(lead.id)?.status).toBe("declined");
  });

  it("serves the desk, ConversationRelay TwiML, and the approve button", async () => {
    const place = restaurant();
    const store = Store.memory();
    const sms = recordingSender();
    await runScenario("catering", { restaurant: place, store, now: NOW });
    const env = loadEnv({
      SKIP_TWILIO_SIGNATURE: "true",
      DEMO_ROUTES: "true",
      PORT: "0",
    });
    const app = createApp({
      env,
      restaurant: place,
      store,
      sms,
      model: null,
      registry: new SessionRegistry(),
      now: () => NOW,
    });
    const server = await listen(app);
    const page = await fetch(`${server.url}/`);
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(html).toMatch(/Priya Shah/);
    expect(html).toMatch(/PENDING OWNER APPROVAL/);
    expect(html).toMatch(/Approve and send text/);

    const voice = await fetch(`${server.url}/voice`, { method: "POST" });
    const xml = await voice.text();
    expect(voice.headers.get("content-type")).toMatch(/xml/);
    expect(xml).toMatch(/<ConversationRelay/);
    expect(xml).toMatch(/ws:\/\/127\.0\.0\.1:\d+\/voice\/relay/);
    expect(xml).toMatch(/Elena/);
    expect(xml).toMatch(/interruptible="any"/);

    const lead = store.leads[0];
    const approved = await fetch(`${server.url}/owner/leads/${lead.id}/approve`, { method: "POST", redirect: "manual" });
    expect(approved.status).toBe(303);
    expect(sms.sent).toHaveLength(1);
    expect(buildHandoffTwiml({ reasonCode: "live-agent-handoff", reason: "caller asked", transferNumber: "+17605550199" }, "+17605550100")).toMatch(/<Number>\+17605550199<\/Number>/);
  });
});

function listen(app: Express): Promise<{ url: string }> {
  const server = app.listen(0, "127.0.0.1");
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.once("listening", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      closers.push(
        () =>
          new Promise((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
          }),
      );
      resolve({ url: `http://127.0.0.1:${port}` });
    });
  });
}
