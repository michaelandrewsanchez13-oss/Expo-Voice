import { describe, expect, it } from "vitest";
import { runLines } from "../src/simulator/run.js";
import { NOW, restaurant } from "./helpers.js";

describe("allergen questions", () => {
  it("names the price, refuses a guarantee, and flags the chef", async () => {
    const run = await runLines(
      ["Does the wood-grilled branzino have shellfish? I'm allergic. How much is it?"],
      { restaurant: restaurant(), now: NOW },
    );
    const reply = run.replies[0];
    expect(reply).toMatch(/42/);
    expect(reply).toMatch(/can't guarantee/i);
    expect(reply).toMatch(/chef/i);
    expect(reply.toLowerCase()).toMatch(/shellfish is not listed/);
    expect(reply.toLowerCase()).not.toMatch(/\bsafe\b|\bguaranteed\b|no risk|100%/);
    expect(run.session.call.allergyNotes.length).toBeGreaterThan(0);
  });
});
