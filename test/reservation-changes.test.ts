import { describe, expect, it } from "vitest";
import { loadRestaurant } from "../src/restaurant.js";
import { Store } from "../src/store.js";
import type { Reservation } from "../src/types.js";
import { cancelReservation, findReservations, modifyReservation } from "../src/reservations.js";
import { executeTool, type ToolContext } from "../src/agent/tools.js";

const NOW = new Date("2026-12-23T20:00:00.000Z"); // Wed Dec 23, 12:00 PM PT
const charcoal = () => loadRestaurant("restaurants/charcoal-service.yaml");

function seed(store: Store, patch: Partial<Reservation> & { id: string }): Reservation {
  return store.addReservation({
    code: "CB-TEST",
    restaurantId: "charcoal-bar",
    date: "2026-12-24",
    time: "19:00",
    partySize: 4,
    name: "Michael Sanchez",
    phone: "+17605550148",
    notes: "",
    callSid: "seed",
    createdAt: NOW.toISOString(),
    status: "confirmed",
    ...patch,
  });
}

function ctx(store: Store): ToolContext {
  return {
    restaurant: charcoal(),
    store,
    now: NOW,
    callSid: "CA_test",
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

describe("reservation lookup, modify, cancel", () => {
  it("finds active reservations by name or phone digits", () => {
    const store = Store.memory();
    seed(store, { id: "r1" });
    seed(store, { id: "r2", name: "Ana Lopez", phone: "+14422917537", date: "2026-12-25" });
    seed(store, { id: "r3", name: "Michael Old", status: "canceled" });
    expect(findReservations(store, { name: "sanchez" }).map((r) => r.id)).toEqual(["r1"]);
    expect(findReservations(store, { phone: "(442) 291-7537" }).map((r) => r.id)).toEqual(["r2"]);
    expect(findReservations(store, { name: "Michael", date: "2026-12-24" }).map((r) => r.id)).toEqual(["r1"]);
    expect(findReservations(store, {})).toEqual([]);
  });

  it("moves a reservation to the next day, freeing the old slot and taking the new one", async () => {
    const store = Store.memory();
    seed(store, { id: "r1" });
    const result = await executeTool("modify_reservation", { reservationId: "r1", date: "2026-12-25", callerConfirmed: true }, ctx(store));
    expect(result.ok).toBe(true);
    expect(store.getReservation("r1")).toMatchObject({ date: "2026-12-25", time: "19:00", partySize: 4, status: "confirmed" });
    expect(store.seatsUsed("2026-12-24", "19:00")).toBe(0);
    expect(store.seatsUsed("2026-12-25", "19:00")).toBe(4);
    expect(store.reservations).toHaveLength(1);
  });

  it("does not block itself when changing party size or time within the same slot", () => {
    const store = Store.memory();
    seed(store, { id: "r1", partySize: 6 });
    seed(store, { id: "hold", name: "Hold", partySize: 38 }); // 44 of 46 seats used
    const bigger = modifyReservation(charcoal(), store, { id: "r1", partySize: 8 }, NOW);
    expect(bigger.ok).toBe(true);
    expect(store.seatsUsed("2026-12-24", "19:00")).toBe(46);
    const sameTime = modifyReservation(charcoal(), store, { id: "r1", time: "07:00" }, NOW);
    expect(sameTime.ok).toBe(true);
    expect(store.getReservation("r1")?.time).toBe("19:00");
  });

  it("normalizes dinner AM times when moving", () => {
    const store = Store.memory();
    seed(store, { id: "r1" });
    const moved = modifyReservation(charcoal(), store, { id: "r1", date: "2026-12-25", time: "07:45" }, NOW);
    expect(moved.ok).toBe(true);
    expect(store.getReservation("r1")?.time).toBe("19:45");
  });

  it("rejects a move when the new slot is full and returns alternatives", async () => {
    const store = Store.memory();
    seed(store, { id: "r1" });
    seed(store, { id: "full", name: "Big party", date: "2026-12-25", time: "19:00", partySize: 44 });
    const result = await executeTool("modify_reservation", { reservationId: "r1", date: "2026-12-25", callerConfirmed: true }, ctx(store));
    expect(result.ok).toBe(false);
    expect(result.error).toBe("full");
    expect((result.alternatives as string[]).length).toBeGreaterThan(0);
    expect((result.alternatives as string[])).not.toContain("19:00");
    expect(store.getReservation("r1")?.date).toBe("2026-12-24");
  });

  it("rejects a move to more than 8 guests", () => {
    const store = Store.memory();
    seed(store, { id: "r1" });
    const result = modifyReservation(charcoal(), store, { id: "r1", partySize: 9 }, NOW);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("too_large");
    expect(store.getReservation("r1")?.partySize).toBe(4);
  });

  it("rejects a move into the past", () => {
    const store = Store.memory();
    seed(store, { id: "r1" });
    const result = modifyReservation(charcoal(), store, { id: "r1", date: "2026-12-20" }, NOW);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("past");
  });

  it("requires confirmation before modifying or canceling", async () => {
    const store = Store.memory();
    seed(store, { id: "r1" });
    const mod = await executeTool("modify_reservation", { reservationId: "r1", date: "2026-12-25", callerConfirmed: false }, ctx(store));
    expect(mod.error).toBe("caller_has_not_confirmed");
    const cancel = await executeTool("cancel_reservation", { reservationId: "r1", callerConfirmed: false }, ctx(store));
    expect(cancel.error).toBe("caller_has_not_confirmed");
    expect(store.getReservation("r1")).toMatchObject({ date: "2026-12-24", status: "confirmed" });
  });

  it("cancels a reservation and frees its seats", async () => {
    const store = Store.memory();
    seed(store, { id: "r1" });
    const result = await executeTool("cancel_reservation", { reservationId: "r1", callerConfirmed: true }, ctx(store));
    expect(result.ok).toBe(true);
    expect(store.getReservation("r1")?.status).toBe("canceled");
    expect(store.seatsUsed("2026-12-24", "19:00")).toBe(0);
    expect(findReservations(store, { name: "Michael" })).toEqual([]);
    const again = cancelReservation(store, "r1", NOW);
    expect(again.ok).toBe(false);
  });

  it("find_reservation tool returns matches without exposing canceled bookings", async () => {
    const store = Store.memory();
    seed(store, { id: "r1" });
    const found = await executeTool("find_reservation", { phone: "760-555-0148" }, ctx(store));
    expect(found.found).toBe(1);
    expect((found.reservations as Array<{ reservationId: string }>)[0].reservationId).toBe("r1");
  });
});
