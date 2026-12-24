import { describe, expect, it } from "vitest";
import { loadRestaurant } from "../src/restaurant.js";
import { Store } from "../src/store.js";
import { buildSystemPrompt } from "../src/agent/prompt.js";
import { executeTool, toolSpecs, type ToolContext } from "../src/agent/tools.js";
import { NOW } from "./helpers.js";

const charcoal = () => loadRestaurant("restaurants/charcoal-service.yaml");

function ctx(store: Store): ToolContext {
  return {
    restaurant: charcoal(),
    store,
    now: NOW,
    callSid: "CA_notes",
    transferNumber: null,
    allergyNotes: [],
    addAllergyNote: () => {},
    setReservationId: () => {},
    setLeadId: () => {},
    setMessageId: () => {},
    setOrderId: () => {},
    setOutcome: () => {},
    setHandoff: () => {},
    kitchen: null,
  };
}

describe("special reservation requests", () => {
  it("tells Elena to save special requests in notes and react before closing", () => {
    const prompt = buildSystemPrompt(charcoal(), NOW);
    expect(prompt).toContain("Special requests on reservations");
    expect(prompt).toContain("notes of create_reservation (or modify_reservation)");
    expect(prompt).toContain("noted on the reservation for the team or manager to confirm availability");
    expect(prompt).toContain("Never jump straight to the closing line while ignoring a request");
    expect(prompt).toContain("never upsell");
  });

  it("describes notes as special requests on create_reservation and modify_reservation", () => {
    for (const name of ["create_reservation", "modify_reservation"]) {
      const spec = toolSpecs.find((tool) => tool.name === name)!;
      const notes = (spec.parameters.properties as Record<string, { description?: string }>).notes;
      expect(notes.description, name).toMatch(/wine bottles/);
      expect(notes.description, name).toMatch(/celebration/);
      expect(notes.description, name).toMatch(/flowers/);
    }
  });

  it("persists special-request notes on create_reservation", async () => {
    const store = Store.memory();
    const result = await executeTool(
      "create_reservation",
      {
        date: "2026-12-11",
        time: "19:00",
        partySize: 2,
        name: "Michael",
        phone: "760-555-0148",
        notes: "2 bottles of Jura 2023 and ice buckets by the table when we arrive",
        callerConfirmed: true,
      },
      ctx(store),
    );
    expect(result.ok).toBe(true);
    expect(store.reservations[0].notes).toBe("2 bottles of Jura 2023 and ice buckets by the table when we arrive");
  });

  it("adds a special request through modify_reservation without losing earlier notes", async () => {
    const store = Store.memory();
    await executeTool(
      "create_reservation",
      { date: "2026-12-11", time: "19:00", partySize: 2, name: "Michael", phone: "760-555-0148", notes: "Sesame allergy.", callerConfirmed: true },
      ctx(store),
    );
    const id = store.reservations[0].id;
    const result = await executeTool("modify_reservation", { reservationId: id, notes: "Anniversary, flowers on the table.", callerConfirmed: true }, ctx(store));
    expect(result.ok).toBe(true);
    expect(store.getReservation(id)?.notes).toBe("Sesame allergy. Anniversary, flowers on the table.");
    await executeTool("modify_reservation", { reservationId: id, notes: "Anniversary, flowers on the table.", callerConfirmed: true }, ctx(store));
    expect(store.getReservation(id)?.notes).toBe("Sesame allergy. Anniversary, flowers on the table.");
  });
});
