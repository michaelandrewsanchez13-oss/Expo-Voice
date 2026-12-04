import { CallSession } from "../agent/session.js";
import type { GeneratedOrder } from "./generate.js";
import { burgerRestaurant } from "./generate.js";
import { ticketsEqual } from "../ordering/model.js";
import { Store } from "../store.js";
import type { Restaurant } from "../restaurant.js";

export type Failure = {
  id: number;
  errors: string[];
  utterance: string;
  corrections: string[];
  transcript: string[];
};

export type BenchReport = {
  seed: number;
  count: number;
  exact: number;
  accuracy: number;
  errors: Record<string, number>;
  failures: Failure[];
};

export async function runBench(orders: GeneratedOrder[], restaurant: Restaurant = burgerRestaurant()): Promise<BenchReport> {
  const failures: Failure[] = [];
  const errors: Record<string, number> = {};
  let exact = 0;
  for (const order of orders) {
    const result = await runOne(order, restaurant);
    if (result.errors.length === 0) {
      exact += 1;
      continue;
    }
    for (const error of result.errors) {
      const bucket = error.startsWith("line")
        ? error.includes("item")
          ? "item"
          : error.includes("qty")
            ? "quantity"
            : error.includes("size")
              ? "size"
              : error.includes("modifier")
                ? "modifier"
                : "line"
        : error.startsWith("total")
          ? "total"
          : error.startsWith("service")
            ? "service"
            : error.startsWith("line count")
              ? "line-count"
              : "other";
      errors[bucket] = (errors[bucket] ?? 0) + 1;
    }
    if (failures.length < 40) failures.push({ id: order.id, errors: result.errors, utterance: order.utterance, corrections: order.corrections, transcript: result.transcript });
  }
  return {
    seed: 0,
    count: orders.length,
    exact,
    accuracy: orders.length ? exact / orders.length : 0,
    errors,
    failures,
  };
}

async function runOne(order: GeneratedOrder, restaurant: Restaurant): Promise<{ errors: string[]; transcript: string[] }> {
  const store = Store.memory();
  const session = new CallSession({ restaurant, store, now: new Date("2026-12-04T18:00:00.000Z"), source: "simulator" });
  const transcript: string[] = [];
  let reply = await speak(session, order.utterance, transcript);
  for (const correction of order.corrections) {
    if (!/anything else/i.test(reply)) {
      return { errors: [`expected a prompt for more items, heard: ${reply}`], transcript };
    }
    reply = await speak(session, correction, transcript);
  }
  reply = await speak(session, "that's it", transcript);
  if (/want fries with that/i.test(reply)) {
    reply = await speak(session, order.upsellAccepted ? "yes please" : "no thanks", transcript);
  }
  if (!/should i place that/i.test(reply)) {
    return { errors: [`expected a read-back, heard: ${reply}`], transcript };
  }
  reply = await speak(session, "yes", transcript);
  const ticket = store.orders[0];
  if (!ticket) return { errors: [`no ticket. last reply: ${reply}`], transcript };
  return { errors: ticketsEqual(ticket, order.expected), transcript };
}

async function speak(session: CallSession, text: string, transcript: string[]): Promise<string> {
  transcript.push(`Caller: ${text}`);
  const result = await session.say(text);
  transcript.push(`Host: ${result.text}`);
  return result.text;
}
