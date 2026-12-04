import { addDaysIso, formatSpokenDate, onOrAfterWeekday, parseDateExpression, todayIso } from "../datetime.js";
import type { ToolModel } from "../agent/llm.js";
import { CallSession } from "../agent/session.js";
import { loadRestaurant, type Restaurant } from "../restaurant.js";
import { Store } from "../store.js";

export type ScenarioName = "reservation" | "catering";

export type ScenarioRun = {
  name: ScenarioName;
  lines: string[];
  replies: string[];
  session: CallSession;
  store: Store;
  restaurant: Restaurant;
  now: Date;
};

export function cateringDate(restaurant: Restaurant, now: Date): string {
  return onOrAfterWeekday(addDaysIso(todayIso(now, restaurant.timezone), 60), 6, restaurant.timezone);
}

export function reservationDate(restaurant: Restaurant, now: Date): string {
  const date = parseDateExpression("next Friday", restaurant.timezone, now);
  if (!date) throw new Error("Could not resolve next Friday");
  return date;
}

export function scenarioLines(name: ScenarioName, restaurant: Restaurant, now: Date): string[] {
  if (name === "reservation") {
    return [
      "What time are you open on Friday?",
      "Does the wood-grilled branzino have shellfish? I'm allergic. How much is it?",
      "I'd like to reserve a table for 4 next Friday at 7 pm.",
      "Michael Sanchez",
      "760-555-0148",
      "Yes, please book it.",
    ];
  }
  const date = cateringDate(restaurant, now);
  const spoken = formatSpokenDate(date, restaurant.timezone, now);
  const withYear = spoken.includes(date.slice(0, 4)) ? spoken : `${spoken}, ${date.slice(0, 4)}`;
  return [
    "I want to talk about catering a rehearsal dinner.",
    `${withYear}, for 24 guests, at our house in Palm Desert.`,
    "The budget is 85 dollars a person. Two guests need gluten-free food. We're ready to book if the menu works.",
    "Priya Shah, 760-555-0199.",
    "Yes, have the owner text me after they approve it.",
  ];
}

export async function runLines(
  lines: string[],
  options: {
    name?: ScenarioName;
    restaurant?: Restaurant;
    store?: Store;
    now?: Date;
    model?: ToolModel | null;
    transferNumber?: string | null;
    from?: string;
  } = {},
): Promise<ScenarioRun> {
  const restaurant = options.restaurant ?? loadRestaurant();
  const store = options.store ?? Store.memory();
  const now = options.now ?? new Date();
  const session = new CallSession({
    restaurant,
    store,
    now,
    model: options.model ?? null,
    transferNumber: options.transferNumber ?? null,
    source: "simulator",
    from: options.from ?? "simulator",
  });
  const replies: string[] = [];
  for (const line of lines) {
    const result = await session.say(line);
    replies.push(result.text);
  }
  return {
    name: options.name ?? "reservation",
    lines,
    replies,
    session,
    store,
    restaurant,
    now,
  };
}

export async function runScenario(
  name: ScenarioName,
  options: {
    restaurant?: Restaurant;
    store?: Store;
    now?: Date;
    model?: ToolModel | null;
    transferNumber?: string | null;
    from?: string;
  } = {},
): Promise<ScenarioRun> {
  const restaurant = options.restaurant ?? loadRestaurant();
  const now = options.now ?? new Date();
  return runLines(scenarioLines(name, restaurant, now), { ...options, restaurant, now, name });
}

export function scenarioSucceeded(run: ScenarioRun): boolean {
  if (run.name === "reservation") {
    const id = run.session.call.reservationId;
    return Boolean(id && run.store.getReservation(id));
  }
  const lead = run.session.call.leadId ? run.store.getLead(run.session.call.leadId) : undefined;
  return Boolean(lead && lead.status === "pending_owner_approval" && lead.temperature === "hot");
}
