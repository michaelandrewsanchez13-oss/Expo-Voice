import { describe, expect, it } from "vitest";
import { ServiceDesk } from "../src/pass/service.js";
import { toastAdapter } from "../src/pos/toastAdapter.js";

function dine(desk: ServiceDesk, table: string, items: Array<{ guid: string; quantity?: number; allergy?: string }>) {
  return desk.acceptPos(
    toastAdapter.parse({
      guid: `sim-${table}-${items.map((item) => item.guid).join("-")}`,
      diningOption: "DINE_IN",
      table: { name: table },
      checks: [
        {
          selections: items.map((item) => ({
            item: { guid: item.guid },
            quantity: item.quantity ?? 1,
            specialRequest: item.allergy ? `${item.allergy} allergy` : "",
          })),
        },
      ],
    }),
  );
}

describe("kitchen command intelligence", () => {
  it("holds table 12 without affecting table 14", () => {
    const desk = new ServiceDesk();
    dine(desk, "12", [{ guid: "gyoza" }, { guid: "cucumber" }]);
    dine(desk, "14", [{ guid: "shishito" }]);
    const held = desk.command("chef", "Hold table 12, still on apps.");
    expect(held.ok).toBe(true);
    expect(held.stations?.sort()).toEqual(["cold", "saute"]);
    desk.advance(20);
    expect(desk.kitchen.plates.filter((plate) => plate.tableLabel === "12").every((plate) => plate.status === "queued")).toBe(true);
    expect(desk.kitchen.plates.find((plate) => plate.tableLabel === "14")?.status).not.toBe("queued");
    expect(desk.earpiece.logs.grill.some((line) => /Hold table 12|Espera mesa 12/.test(line.text))).toBe(false);
  });

  it("resumes table 12 without creating duplicate tickets", () => {
    const desk = new ServiceDesk();
    dine(desk, "12", [{ guid: "gyoza" }]);
    const before = desk.kitchen.plates.length;
    desk.command("chef", "Hold table 12");
    const resumed = desk.command("chef", "Resume table 12");
    expect(resumed.ok).toBe(true);
    expect(desk.kitchen.plates.length).toBe(before);
    expect(desk.pass.tickets()).toHaveLength(1);
  });

  it("rejects ambiguous table references", () => {
    const desk = new ServiceDesk();
    dine(desk, "12", [{ guid: "gyoza" }]);
    dine(desk, "14", [{ guid: "edamame" }]);
    const missing = desk.command("chef", "Hold table");
    expect(missing.ok).toBe(false);
    expect(missing.spoken).toMatch(/Which table/);
    const unknown = desk.command("chef", "Hold table 99");
    expect(unknown.ok).toBe(false);
  });

  it("identifies the intended course", () => {
    const desk = new ServiceDesk();
    dine(desk, "12", [{ guid: "gyoza" }, { guid: "wagyu" }]);
    const fired = desk.command("chef", "Fire table 12 mains");
    expect(fired.ok).toBe(true);
    expect(fired.spoken).toMatch(/main/);
    desk.advance(20);
    expect(desk.kitchen.plates.find((plate) => plate.itemId === "wagyu")?.status).not.toBe("queued");
  });
});

describe("course pacing intelligence", () => {
  it("keeps independent course states and recommends without firing", () => {
    const desk = new ServiceDesk();
    dine(desk, "12", [{ guid: "gyoza" }, { guid: "wagyu" }, { guid: "mochi" }]);
    desk.advance(20);
    const pace = desk.intel.pacing("12")[0];
    expect(pace?.apps).toBe("working");
    expect(pace?.mains).toBe("held");
    expect(pace?.dessert).toBe("held");
    expect(pace?.spoken).toMatch(/will not fire/);
    expect(desk.kitchen.plates.find((plate) => plate.itemId === "wagyu")?.status).toBe("queued");
  });

  it("identifies a delayed station", () => {
    const desk = new ServiceDesk();
    dine(desk, "4", [{ guid: "wagyu" }]);
    desk.kitchen.plates[0]!.orderAt = -1000;
    const delayed = desk.command("chef", "What is delayed?");
    expect(delayed.spoken).toMatch(/grill|wagyu|Delayed/i);
  });
});

describe("multilingual station routing", () => {
  it("keeps English on grill and saute, Spanish on cold, and English on the pass", () => {
    const desk = new ServiceDesk();
    dine(desk, "12", [{ guid: "shishito" }, { guid: "gyoza" }, { guid: "cucumber", allergy: "sesame" }]);
    desk.advance(90);
    expect(desk.earpiece.logs.grill.some((line) => /Fire table 12/.test(line.text))).toBe(true);
    expect(desk.earpiece.logs.saute.some((line) => /Fire table 12/.test(line.text))).toBe(true);
    expect(desk.earpiece.logs.cold.some((line) => /ALERGIA/.test(line.text) && /sésamo/.test(line.text))).toBe(true);
    expect(desk.earpiece.logs.cold.some((line) => /Fire table/.test(line.text))).toBe(false);
    const board = desk.pass.snapshot();
    const ticket = board.tickets.find((entry) => entry.table === "12");
    expect(ticket?.items.some((item) => item.allergy === "sesame")).toBe(true);
    expect(JSON.stringify(board)).not.toMatch(/ALERGIA|sésamo|Fuego/);
    const routed = desk.intel.instructions.find((instruction) => instruction.target_station === "cold" && /ALLERGY/.test(instruction.original_text));
    expect(routed?.original_text).toMatch(/ALLERGY/);
    expect(routed?.translated_text).toMatch(/ALERGIA/);
    expect(routed?.original_text).not.toBe(routed?.translated_text);
  });
});

describe("allergy safety and verification", () => {
  it("holds a sesame ticket until station receipt and separate chef verification", () => {
    const desk = new ServiceDesk();
    desk.acceptPos({
      externalId: "takeout-1",
      source: "takeout",
      table: "pickup",
      pickup: "7:30 PM",
      items: [{ itemId: "cucumber", quantity: 1, mods: [], allergy: "sesame" }],
    });
    const plate = desk.kitchen.plates.find((entry) => entry.allergy === "sesame");
    expect(plate?.status).toBe("queued");
    expect(desk.intel.verifications[0]?.allergy_type).toBe("sesame");
    expect(desk.intel.verifications[0]?.required_stations).toEqual(["cold"]);
    desk.advance(20);
    expect(plate?.status).toBe("queued");
    desk.hear("cold", "oído");
    expect(plate?.acked).toBe(true);
    expect(plate?.chefVerified).toBe(false);
    expect(plate?.status).toBe("queued");
    const auto = desk.command("chef", "Verify allergy pickup");
    expect(auto.ok).toBe(true);
    expect(plate?.chefVerified).toBe(true);
    desk.advance(20);
    expect(plate?.status).not.toBe("queued");
  });

  it("escalates a missing acknowledgment and rejects release without verification", () => {
    const desk = new ServiceDesk();
    desk.acceptPos({
      externalId: "takeout-2",
      source: "takeout",
      table: "pickup",
      items: [{ itemId: "cucumber", quantity: 1, mods: [], allergy: "sesame" }],
    });
    desk.advance(45);
    expect(desk.intel.verifications[0]?.state).toBe("ESCALATION_REQUIRED");
    expect(desk.kitchen.plates[0]?.status).toBe("queued");
    const denied = desk.command("chef", "Verify allergy pickup");
    expect(denied.ok).toBe(false);
    expect(desk.kitchen.plates[0]?.chefVerified).toBe(false);
    const cook = desk.command("cook", "Verify allergy pickup");
    expect(cook.ok).toBe(false);
  });
});

describe("service intelligence", () => {
  it("records a timeline and simulated metrics from actual events", () => {
    const desk = new ServiceDesk();
    dine(desk, "12", [{ guid: "gyoza" }]);
    desk.advance(20);
    desk.hear("saute", "heard");
    desk.command("chef", "Hold table 12, still on apps.");
    const report = desk.intel.report();
    expect(report.simulated).toBe(true);
    expect(report.note).toMatch(/simulated service/);
    expect(report.note).toMatch(/not live restaurant performance/);
    expect(report.timeline.some((event) => event.event_type === "ticket_created")).toBe(true);
    expect(report.timeline.some((event) => event.event_type === "ticket_held")).toBe(true);
    expect(report.totalOrders).toBe(1);
    expect(report.timeline.every((event) => event.simulated)).toBe(true);
  });
});

describe("recovery and escalation", () => {
  it("retries a missed notification without duplicating tickets and keeps the safety hold", () => {
    const desk = new ServiceDesk();
    desk.acceptPos({
      externalId: "takeout-3",
      source: "takeout",
      table: "pickup",
      items: [{ itemId: "cucumber", quantity: 1, mods: [], allergy: "sesame" }],
    });
    const before = desk.kitchen.plates.length;
    desk.advance(25);
    expect(desk.earpiece.logs.cold.some((line) => /Otra vez|Again/.test(line.text))).toBe(true);
    expect(desk.kitchen.plates.length).toBe(before);
    expect(desk.kitchen.plates[0]?.status).toBe("queued");
  });

  it("recovers an interrupted conversation without losing kitchen state", () => {
    const desk = new ServiceDesk();
    dine(desk, "12", [{ guid: "gyoza" }, { guid: "cucumber" }]);
    desk.command("chef", "Hold table 12, still on apps.");
    const plates = desk.kitchen.plates.length;
    desk.intel.interrupt();
    const recovered = desk.intel.recover();
    expect(desk.intel.interrupted).toBe(false);
    expect(desk.kitchen.plates.length).toBe(plates);
    expect(desk.kitchen.heldTables.has("12")).toBe(true);
    expect(recovered.ok).toBe(true);
  });
});
