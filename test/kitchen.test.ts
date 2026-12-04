import { describe, expect, it } from "vitest";
import { Kitchen } from "../src/kitchen/engine.js";
import { loadCharcoalMenu } from "../src/kitchen/menu.js";
import { runNight, planNight } from "../src/kitchen/simulate.js";

const menu = loadCharcoalMenu();

describe("Expo Kitchen", () => {
  it("routes every Charcoal Bar dish to the station that cooks it", () => {
    const expected: Record<string, string> = {
      wagyu: "konro",
      tsukune: "konro",
      "yaki-onigiri": "konro",
      karaage: "fry",
      gyoza: "fry",
      "shio-ramen": "wok",
      yakisoba: "wok",
      cucumber: "cold",
      edamame: "cold",
      "tuna-crudo": "cold",
      mochi: "pastry",
      "soft-serve": "pastry",
      "dewasansan": "bar",
    };
    for (const [id, station] of Object.entries(expected)) {
      expect(menu.items.find((item) => item.id === id)?.station).toBe(station);
    }
  });

  it("holds a fast skewer so it lands with the ramen", () => {
    const kitchen = new Kitchen(menu, "expo");
    kitchen.submit({
      tableId: "t1",
      tableLabel: "12",
      wave: 0,
      at: 0,
      items: [{ itemId: "shio-ramen" }, { itemId: "shishito" }],
    });
    kitchen.advanceTo(30);
    const ramen = kitchen.plates.find((plate) => plate.itemId === "shio-ramen");
    const shishito = kitchen.plates.find((plate) => plate.itemId === "shishito");
    expect(ramen?.status).toBe("cooking");
    expect(shishito?.status).toBe("queued");
    kitchen.advanceTo(240);
    expect(shishito?.fireAt).toBeGreaterThan(ramen?.fireAt ?? 0);
  });

  it("never loses, duplicates, or misroutes a plate, including an 86 and an allergy", () => {
    const kitchen = new Kitchen(menu, "expo");
    kitchen.submit({
      tableId: "t4",
      tableLabel: "4",
      wave: 0,
      at: 0,
      items: [
        { itemId: "cucumber", allergy: "sesame" },
        { itemId: "wagyu" },
        { itemId: "wagyu" },
      ],
    });
    expect(kitchen.plates.find((plate) => plate.allergy)?.status).toBe("queued");
    kitchen.advanceTo(10);
    expect(kitchen.plates.find((plate) => plate.allergy)?.status).toBe("queued");
    kitchen.eightySix("tuna-crudo", 20);
    kitchen.submit({ tableId: "t9", tableLabel: "9", wave: 0, at: 30, items: [{ itemId: "tuna-crudo" }] });
    kitchen.advanceTo(600);
    kitchen.drain(4000);
    const audit = kitchen.audit();
    expect(audit.lost).toBe(0);
    expect(audit.duplicate).toBe(0);
    expect(audit.misrouted).toBe(0);
    expect(audit.stuck).toBe(0);
    expect(kitchen.plates.filter((plate) => plate.itemId === "wagyu" && plate.status === "served")).toHaveLength(2);
    expect(kitchen.plates.find((plate) => plate.itemId === "tuna-crudo")?.voidReason).toBe("86");
    expect(kitchen.callouts.some((callout) => callout.text.startsWith("ALLERGY"))).toBe(true);
  });

  it("keeps ticket accuracy at 100% for both expo and first-in-first-out", () => {
    const plan = planNight(menu, 20261204);
    for (const policy of ["expo", "fifo"] as const) {
      const kitchen = runNight(menu, plan, policy);
      const audit = kitchen.audit();
      expect(audit.lost).toBe(0);
      expect(audit.duplicate).toBe(0);
      expect(audit.misrouted).toBe(0);
      expect(audit.stuck).toBe(0);
      expect(audit.submitted).toBeGreaterThan(20);
    }
  });
});
