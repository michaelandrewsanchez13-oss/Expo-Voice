import { describe, expect, it } from "vitest";
import { addDaysIso, todayIso } from "../src/datetime.js";
import { scoreLead } from "../src/agent/scoring.js";
import { cateringDate, runScenario } from "../src/simulator/run.js";
import { NOW, restaurant } from "./helpers.js";

describe("catering lead", () => {
  it("scores a ready in-valley rehearsal dinner as hot and does not text anyone", async () => {
    const place = restaurant();
    const run = await runScenario("catering", { restaurant: place, now: NOW });
    const lead = run.store.leads[0];
    expect(lead.status).toBe("pending_owner_approval");
    expect(lead.temperature).toBe("hot");
    expect(lead.score).toBe(10);
    expect(lead.eventDate).toBe(cateringDate(place, NOW));
    expect(lead.eventDate).toBe("2027-02-06");
    expect(lead.guestCount).toBe(24);
    expect(lead.budgetPerPerson).toBe(85);
    expect(lead.contactName).toBe("Priya Shah");
    expect(lead.contactPhone).toBe("+17605550199");
    expect(lead.location).toMatch(/Palm Desert/);
    expect(lead.inServiceArea).toBe(true);
    expect(lead.readyToBook).toBe(true);
    expect(lead.quoteOutline).toMatch(/PENDING OWNER APPROVAL/);
    expect(lead.followUpText).toMatch(/Priya/);
    expect(lead.followUpText).not.toMatch(/PENDING/);
    expect(lead.smsSid).toBeNull();
    expect(run.replies.at(-1)).toMatch(/approve/i);
    expect(run.replies.at(-1)).toMatch(/until/);
    expect(run.session.call.outcome).toBe("catering_lead");
  });

  it("will not save a lead the caller has not agreed to", async () => {
    const { session, store } = await import("./helpers.js").then((helpers) => helpers.fixture());
    const result = await session.callTool("create_expo_lead", {
      contactName: "Priya Shah",
      contactPhone: "760-555-0199",
      eventDate: "2027-02-06",
      guestCount: 24,
      location: "Private home in Palm Desert",
      occasion: "rehearsal dinner",
      budgetPerPerson: 85,
      dietaryNeeds: "gluten-free",
      readyToBook: true,
      callerAgreedToOwnerFollowUp: false,
    });
    expect(result.ok).toBe(false);
    expect(store.leads).toHaveLength(0);
  });

  it("marks warm, cold, and incomplete leads without calling them hot", () => {
    const place = restaurant();
    const later = addDaysIso(todayIso(NOW, place.timezone), 30);
    const warm = scoreLead(
      {
        budgetPerPerson: 40,
        guestCount: 14,
        location: "Palm Desert",
        occasion: "birthday",
        eventDate: later,
        readyToBook: false,
      },
      place,
      NOW,
    );
    expect(warm.temperature).toBe("warm");
    expect(warm.score).toBe(4);

    const cold = scoreLead(
      {
        budgetPerPerson: 20,
        guestCount: 10,
        location: "Los Angeles",
        occasion: "birthday",
        eventDate: later,
        readyToBook: false,
      },
      place,
      NOW,
    );
    expect(cold.temperature).toBe("cold");
    expect(cold.inServiceArea).toBe(false);

    const incomplete = scoreLead(
      {
        budgetPerPerson: null,
        guestCount: 30,
        location: "Palm Desert",
        occasion: "wedding",
        eventDate: later,
        readyToBook: true,
      },
      place,
      NOW,
    );
    expect(incomplete.score).toBeGreaterThanOrEqual(6);
    expect(incomplete.temperature).not.toBe("hot");
  });
});
