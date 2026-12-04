import { describe, expect, it } from "vitest";
import { runLines } from "../src/simulator/run.js";
import { NOW, restaurant } from "./helpers.js";

describe("hours, location, and parking", () => {
  it("answers Friday hours and says Monday is closed", async () => {
    const run = await runLines(["What time are you open on Friday?", "Are you open on Monday?"], {
      restaurant: restaurant(),
      now: NOW,
    });
    expect(run.replies[0]).toMatch(/Friday/i);
    expect(run.replies[0]).toMatch(/5 PM/);
    expect(run.replies[0]).toMatch(/10:30 PM/);
    expect(run.replies[1]).toMatch(/closed/i);
    expect(run.replies[1]).toMatch(/Monday/);
  });

  it("gives the address and valet parking together", async () => {
    const run = await runLines(["Where are you, and do you have parking?"], { restaurant: restaurant(), now: NOW });
    expect(run.replies[0]).toMatch(/Palm Desert/);
    expect(run.replies[0]).toMatch(/Citrus Row/);
    expect(run.replies[0]).toMatch(/valet/i);
  });
});
