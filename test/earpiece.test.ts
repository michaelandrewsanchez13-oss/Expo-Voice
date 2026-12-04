import { describe, expect, it } from "vitest";
import { EarpieceHub, playPeak } from "../src/earpiece/hub.js";
import { Pacer } from "../src/earpiece/pace.js";
import { parseCook } from "../src/earpiece/parse.js";
import { Kitchen } from "../src/kitchen/engine.js";
import { loadCharcoalMenu } from "../src/kitchen/menu.js";

const menu = loadCharcoalMenu();

function hub(): { kitchen: Kitchen; ear: EarpieceHub } {
  const kitchen = new Kitchen(menu, "expo");
  kitchen.voiceAck = true;
  const ear = new EarpieceHub(kitchen);
  return { kitchen, ear };
}

describe("earpiece voice commands", () => {
  it("parses heard, a time call, an 86, a refire, and behind", () => {
    expect(parseCook("heard")).toEqual({ type: "ack" });
    expect(parseCook("heard, two wagyu")).toEqual({ type: "ack", detail: "two wagyu" });
    expect(parseCook("need two minutes on table 8")).toEqual({ type: "extend", minutes: 2, table: "8" });
    expect(parseCook("eighty-six karaage")).toEqual({ type: "86", item: "karaage" });
    expect(parseCook("86 karaage")).toEqual({ type: "86", item: "karaage" });
    expect(parseCook("refire table 4 crudo")).toEqual({ type: "refire", table: "4", item: "crudo" });
    expect(parseCook("behind")).toEqual({ type: "behind" });
  });

  it("sends a note to cold and not to fry, and an all-hands line to everyone", () => {
    const { ear } = hub();
    ear.chef("exec", ["cold"], "Slow down table 12, they're still on drinks.");
    expect(ear.logs.cold.some((line) => line.text.includes("still on drinks"))).toBe(true);
    expect(ear.logs.fry.some((line) => line.text.includes("still on drinks"))).toBe(false);
    ear.chef("exec", "all", "Great push, cold, we're through the rush.");
    expect(ear.logs.fry.some((line) => line.text.includes("Great push"))).toBe(true);
    expect(ear.logs.konro.some((line) => line.text.includes("Great push"))).toBe(true);
    expect(ear.logs.sous.some((line) => line.text.includes("Great push"))).toBe(true);
  });

  it("will not fire an allergy plate until that station says heard", () => {
    const { kitchen, ear } = hub();
    kitchen.submit({
      tableId: "t4",
      tableLabel: "4",
      wave: 0,
      at: 0,
      items: [{ itemId: "cucumber", allergy: "sesame" }, { itemId: "gyoza" }],
    });
    kitchen.advanceTo(90);
    const cucumber = kitchen.plates.find((plate) => plate.itemId === "cucumber");
    expect(cucumber?.status).toBe("queued");
    expect(ear.logs.cold.some((line) => line.text.includes("ALLERGY"))).toBe(true);
    expect(ear.logs.fry.some((line) => line.text.includes("ALLERGY"))).toBe(false);
    expect(ear.logs.sous.some((line) => line.text.includes("ALLERGY"))).toBe(true);
    ear.hear("cold", "heard", 12);
    expect(cucumber?.acked).toBe(true);
    kitchen.advanceTo(300);
    expect(cucumber?.fireAt).not.toBeNull();
  });

  it("repeats an allergy and escalates to the sous when nobody answers", () => {
    const { kitchen, ear } = hub();
    kitchen.submit({
      tableId: "t7",
      tableLabel: "7",
      wave: 0,
      at: 0,
      items: [{ itemId: "tuna-crudo", allergy: "fish" }],
    });
    ear.step(45);
    expect(ear.escalations).toBe(1);
    expect(ear.logs.sous.some((line) => line.text.includes("has not answered"))).toBe(true);
    expect(ear.logs.fry.some((line) => line.text.includes("ALLERGY"))).toBe(false);
    const crudo = kitchen.plates.find((plate) => plate.itemId === "tuna-crudo");
    expect(crudo?.acked).toBe(false);
    ear.step(70);
    expect(crudo?.acked).toBe(true);
  });

  it("plays a peak where konro hears the grill and cold hears the allergy", () => {
    const { ear, kitchen } = hub();
    playPeak(ear);
    expect(ear.logs.konro.some((line) => line.text.includes("wagyu"))).toBe(true);
    expect(ear.logs.cold.some((line) => line.text.includes("ALLERGY"))).toBe(true);
    expect(ear.logs.fry.some((line) => line.text.includes("ALLERGY") || line.text.includes("still on drinks"))).toBe(false);
    expect(ear.logs.cold.some((line) => line.text.includes("still on drinks"))).toBe(true);
    const cucumber = kitchen.plates.find((plate) => plate.itemId === "cucumber");
    expect(cucumber?.status).toBe("queued");
  });

  it("holds the next line while a cook is answering, and lets an allergy jump the queue", () => {
    const pacer = new Pacer();
    pacer.push("cold", "Fire table 2: one cucumber.", "routine");
    pacer.push("cold", "ALLERGY table 2, sesame.", "urgent");
    pacer.setHearing("cold", true);
    expect(pacer.take("cold", 0, 0)).toBeNull();
    pacer.setHearing("cold", false);
    expect(pacer.take("cold", 0, 0)).toContain("ALLERGY");
  });
});
