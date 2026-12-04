import { describe, expect, it } from "vitest";
import { reservationDate, runLines, runScenario, scenarioLines } from "../src/simulator/run.js";
import { NOW, restaurant } from "./helpers.js";

describe("reservation call", () => {
  it("books a table only after reading the details back", async () => {
    const place = restaurant();
    const lines = scenarioLines("reservation", place, NOW);
    const partial = await runLines(lines.slice(0, -1), { restaurant: place, now: NOW, name: "reservation" });
    expect(partial.store.reservations).toHaveLength(0);
    expect(partial.replies.at(-1)).toMatch(/Michael Sanchez/);
    expect(partial.replies.at(-1)).toMatch(/760-555-0148/);
    expect(partial.replies.at(-1)).toMatch(/7 PM/);
    expect(partial.replies.at(-1)).toMatch(/December/);
    expect(partial.replies.at(-1)).toMatch(/Should I book/i);

    const full = await runScenario("reservation", { restaurant: place, now: NOW });
    expect(full.replies[0]).toMatch(/10:30 PM/);
    const saved = full.store.reservations[0];
    expect(saved.date).toBe("2026-12-11");
    expect(saved.date).toBe(reservationDate(place, NOW));
    expect(saved.time).toBe("19:00");
    expect(saved.partySize).toBe(4);
    expect(saved.name).toBe("Michael Sanchez");
    expect(saved.phone).toBe("+17605550148");
    expect(saved.notes.toLowerCase()).toMatch(/allerg|shellfish|branzino/);
    expect(full.replies.at(-1)).toMatch(/booked/i);
    expect(full.replies.at(-1)).toMatch(saved.code);
    expect(full.session.call.outcome).toBe("reservation");
  });

  it("refuses to book before the caller says yes", async () => {
    const { session, store } = await import("./helpers.js").then((helpers) => helpers.fixture());
    const result = await session.callTool("create_reservation", {
      date: "2026-12-11",
      time: "19:00",
      partySize: 4,
      name: "Michael Sanchez",
      phone: "760-555-0148",
      callerConfirmed: false,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("caller_has_not_confirmed");
    expect(store.reservations).toHaveLength(0);
  });

  it("offers another time when the seating is full", async () => {
    const place = restaurant();
    const date = reservationDate(place, NOW);
    const { store, session } = await import("./helpers.js").then((helpers) => helpers.fixture());
    store.addReservation({
      id: "res_seed",
      code: "MV-SEED",
      restaurantId: place.id,
      date,
      time: "19:00",
      partySize: 34,
      name: "Private hold",
      phone: "+17605550111",
      notes: "",
      callSid: "seed",
      createdAt: NOW.toISOString(),
      status: "confirmed",
    });
    const reply = await session.say("I'd like to reserve a table for 4 next Friday at 7 pm.");
    expect(reply.text).toMatch(/7:30 PM/);
    expect(store.reservations.filter((item) => item.partySize === 4)).toHaveLength(0);
  });
});
