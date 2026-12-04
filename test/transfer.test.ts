import { describe, expect, it } from "vitest";
import { runLines } from "../src/simulator/run.js";
import { NOW, fixture, restaurant } from "./helpers.js";

describe("transfer and messages", () => {
  it("hands the call to the configured host number", async () => {
    const run = await runLines(["Can I speak to a person?"], {
      restaurant: restaurant(),
      now: NOW,
      transferNumber: "+17605550199",
    });
    expect(run.replies[0]).toMatch(/connect|host/i);
    expect(run.session.pendingHandoff?.reasonCode).toBe("live-agent-handoff");
    expect(run.session.pendingHandoff?.transferNumber).toBe("+17605550199");
    expect(run.session.call.outcome).toBe("transfer");
  });

  it("takes a message when no host number is configured", async () => {
    const run = await runLines(
      [
        "Transfer me to the manager.",
        "Please tell them I'll call back about the patio. This is Alex Kim at 760-555-0100.",
        "Yes.",
      ],
      { restaurant: restaurant(), now: NOW, transferNumber: null },
    );
    expect(run.replies[0]).toMatch(/message/i);
    expect(run.session.pendingHandoff).toBeNull();
    expect(run.store.messages).toHaveLength(1);
    expect(run.store.messages[0].callerName).toBe("Alex Kim");
    expect(run.store.messages[0].callbackNumber).toBe("+17605550100");
    expect(run.store.messages[0].body).toMatch(/patio/i);
    expect(run.session.call.outcome).toBe("message");
  });

  it("keeps only the words the caller actually heard when they interrupt", async () => {
    const { session } = fixture();
    await session.say("What time are you open on Friday?");
    session.interrupt("Friday we're open for dinner from 5");
    const last = session.call.transcript.filter((turn) => turn.role === "assistant").at(-1);
    expect(last?.text).toBe("Friday we're open for dinner from 5");
  });
});
