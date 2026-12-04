import { daysBetween, todayIso } from "../datetime.js";
import { serviceAreaMatch, type Restaurant } from "../restaurant.js";
import type { LeadTemperature } from "../types.js";

export type ScoreInput = {
  budgetPerPerson: number | null;
  guestCount: number | null;
  location: string | null;
  occasion: string | null;
  eventDate: string | null;
  readyToBook: boolean;
};

export type ScoreResult = {
  score: number;
  temperature: LeadTemperature;
  inServiceArea: boolean;
  reasons: string[];
};

export function scoreLead(input: ScoreInput, restaurant: Restaurant, now: Date): ScoreResult {
  const reasons: string[] = [];
  let score = 0;
  const rules = restaurant.scoring;
  const matchedCity = input.location ? serviceAreaMatch(input.location, restaurant) : null;
  const inServiceArea = Boolean(matchedCity);

  if (input.budgetPerPerson == null) {
    reasons.push("Budget was not provided");
  } else if (input.budgetPerPerson >= rules.hotBudgetPerPerson) {
    score += 3;
    reasons.push(`Budget $${input.budgetPerPerson} per person meets the $${rules.hotBudgetPerPerson} hot threshold`);
  } else if (input.budgetPerPerson >= rules.warmBudgetPerPerson) {
    score += 1;
    reasons.push(
      `Budget $${input.budgetPerPerson} per person is workable and under the $${rules.hotBudgetPerPerson} hot threshold`,
    );
  } else {
    reasons.push(`Budget $${input.budgetPerPerson} per person is below the usual catering range`);
  }

  if (input.guestCount == null) {
    reasons.push("Guest count was not provided");
  } else if (input.guestCount >= rules.largeGuestCount) {
    score += 2;
    reasons.push(`Guest count is ${rules.largeGuestCount} or more`);
  } else if (input.guestCount >= rules.midGuestCount) {
    score += 1;
    reasons.push("Guest count is a mid-size event");
  } else {
    reasons.push("Guest count is small for a catering booking");
  }

  if (inServiceArea) {
    score += 2;
    reasons.push(`Location is inside the service area (${matchedCity})`);
  } else {
    score -= 2;
    reasons.push("Location is outside the service area");
  }

  const occasion = input.occasion?.toLowerCase() ?? "";
  const highValue = rules.highValueOccasions.some((name) => occasion.includes(name.toLowerCase()));
  if (highValue) {
    score += 1;
    reasons.push("High-value occasion");
  } else if (input.occasion) {
    reasons.push("Occasion is not marked high-value");
  }

  if (input.readyToBook) {
    score += 2;
    reasons.push("Caller is ready to book or asked for a quote");
  } else {
    reasons.push("Caller has not said they are ready to book");
  }

  if (input.eventDate) {
    const days = daysBetween(todayIso(now, restaurant.timezone), input.eventDate);
    if (days < 0) reasons.push("Event date is in the past");
    else if (days <= rules.soonDays) {
      score += 1;
      reasons.push(`Event is within ${rules.soonDays} days`);
    }
  } else {
    reasons.push("Event date was not provided");
  }

  let temperature: LeadTemperature;
  const budgetTooLowForTravel = (input.budgetPerPerson ?? 0) < rules.hotBudgetPerPerson;
  if (!inServiceArea && budgetTooLowForTravel) {
    temperature = "cold";
    reasons.push("Out of area and budget is under the hot threshold, so this stays cold");
  } else if (input.budgetPerPerson == null || input.eventDate == null) {
    temperature = score >= rules.warmScore ? "warm" : "cold";
    reasons.push("Missing budget or date, so this cannot be marked hot");
  } else if (score >= rules.hotScore) temperature = "hot";
  else if (score >= rules.warmScore) temperature = "warm";
  else temperature = "cold";

  return { score, temperature, inServiceArea, reasons };
}
