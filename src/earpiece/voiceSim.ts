import { clockLabel, type Kitchen } from "../kitchen/engine.js";
import type { CharcoalMenu } from "../kitchen/menu.js";
import { planNight, runNight, type NightPlan } from "../kitchen/simulate.js";
import { EarpieceHub, type EarLine } from "./hub.js";
import { COOK_ROLES, type EarRole } from "./roles.js";

const PEAK_START = 120 * 60;
const PEAK_END = 180 * 60;
const LOAD_CAP = 8;

export type VoiceNight = {
  seed: number;
  hub: EarpieceHub;
  kitchen: Kitchen;
  ack: { count: number; median: number; p95: number };
  escalations: number;
  maxPerMinute: number;
  hotStation: string;
  overCap: { role: string; minute: string; count: number }[];
};

export function runVoiceNight(menu: CharcoalMenu, plan: NightPlan): VoiceNight {
  const rng = mulberry32(plan.seed ^ 0x9e3779b9);
  let hub!: EarpieceHub;
  let slowed = false;
  let praised = false;
  let bigParty = false;
  const eight = plan.tables.find((table) => table.party >= 8);
  const kitchen = runNight(menu, plan, "expo", undefined, {
    voiceAck: true,
    onKitchen: (created) => {
      hub = new EarpieceHub(created);
      hub.gapSeconds = 6;
      hub.autoReply = { rng, miss: 0.2, never: 0.15 };
    },
    onTick: (_created, now) => {
      if (eight && !bigParty && now >= eight.arrive) {
        bigParty = true;
        hub.announce(`Big party seated, table ${eight.label}, ${eight.party} guests.`, now);
      }
      if (!slowed && now >= 130 * 60) {
        slowed = true;
        hub.chef("exec", ["cold"], "Slow down table 12, they're still on drinks.", now);
      }
      if (!praised && now >= 170 * 60) {
        praised = true;
        hub.chef("exec", "all", "Great push, cold, we're through the rush.", now);
      }
      hub.step(now);
    },
  });
  hub.step(kitchen.now + 90);
  kitchen.drain(kitchen.now + 3600);
  const load = messageLoad(hub);
  const latencies = hub.ackLatencies.slice().sort((a, b) => a - b);
  return {
    seed: plan.seed,
    hub,
    kitchen,
    ack: { count: latencies.length, median: percentile(latencies, 0.5), p95: percentile(latencies, 0.95) },
    escalations: hub.escalations,
    maxPerMinute: load.max,
    hotStation: load.role,
    overCap: load.over,
  };
}

export function runVoiceStudy(menu: CharcoalMenu, nights: number, seed: number): { nights: VoiceNight[]; summary: string; transcript: string } {
  const results = Array.from({ length: nights }, (_, index) => runVoiceNight(menu, planNight(menu, seed + index * 997)));
  const latencies = results.flatMap((night) => night.hub.ackLatencies).sort((a, b) => a - b);
  const escalations = results.reduce((sum, night) => sum + night.escalations, 0);
  const over = results.flatMap((night) => night.overCap);
  const hottest = results.reduce((best, night) => (night.maxPerMinute > best.maxPerMinute ? night : best), results[0]);
  const sample = results.reduce((best, night) => (night.hub.logs.cold.length + night.hub.logs.konro.length > best.hub.logs.cold.length + best.hub.logs.konro.length ? night : best));
  const summary = [
    `# Expo Kitchen earpiece simulation`,
    ``,
    `This is a model of cooks answering in an earpiece, not a recording of a live line. ${nights} nights, seed family ${seed}. Each cook hears only their station, plus all-hands. Allergy plates wait for "heard". A missed answer repeats at 20 seconds and escalates to the sous at 40. The sous then answers so the plate can fire. Message cap is ${LOAD_CAP} delivered lines per station per minute during 7–8 PM. Routine lines in the same breath are batched, and Expo will not talk over a reply.`,
    ``,
    `Allergy answers: ${latencies.length}. Median ${latencies.length ? latencies[Math.floor(latencies.length / 2)] : 0}s, 95th percentile ${percentile(latencies, 0.95)}s. Escalations to the sous: ${escalations}.`,
    `Busiest station-minute in the 7–8 PM hour: ${hottest?.hotStation ?? "none"} at ${hottest?.maxPerMinute ?? 0} messages. Stations over ${LOAD_CAP} in one minute: ${over.length ? over.map((row) => `${row.role} ${row.minute} (${row.count})`).join(", ") : "none"}.`,
    ``,
    transcriptOf(sample?.hub),
  ].join("\n");
  return { nights: results, summary, transcript: transcriptOf(sample?.hub) };
}

function transcriptOf(hub: EarpieceHub | undefined): string {
  if (!hub) return "";
  const windowed = (role: EarRole) =>
    hub.logs[role].filter((line) => line.at >= PEAK_START && line.at <= PEAK_START + 25 * 60).slice(0, 14);
  return [
    `## What konro hears vs what cold hears`,
    ``,
    `One busy night, 7:00–7:25 PM. Same service. Different ears.`,
    ``,
    `### Konro`,
    ...formatLines(windowed("konro")),
    ``,
    `### Cold`,
    ...formatLines(windowed("cold")),
    ``,
    `### Chef on the cold earpiece`,
    ...formatLines(hub.logs.cold.filter((line) => line.text.startsWith("Chef:")).slice(0, 2)),
  ].join("\n");
}

function formatLines(lines: EarLine[]): string[] {
  if (!lines.length) return ["- Quiet."];
  return lines.map((line) => `- ${clockLabel(line.at)} ${line.text}`);
}

function messageLoad(hub: EarpieceHub): { max: number; role: string; over: { role: string; minute: string; count: number }[] } {
  const counts = new Map<string, number>();
  let max = 0;
  let role = "none";
  for (const ear of [...COOK_ROLES, "pass"] as const) {
    for (const line of hub.logs[ear]) {
      if (line.at < PEAK_START || line.at >= PEAK_END) continue;
      if (line.kind === "reply" || line.kind === "lineup") continue;
      const minute = Math.floor(line.at / 60);
      const key = `${ear}:${minute}`;
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      if (count > max) {
        max = count;
        role = ear;
      }
    }
  }
  const over = [...counts.entries()]
    .filter(([, count]) => count > LOAD_CAP)
    .map(([key, count]) => {
      const [ear, minute] = key.split(":");
      return { role: ear ?? "none", minute: clockLabel(Number(minute) * 60), count };
    });
  return { max, role, over };
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const index = Math.min(values.length - 1, Math.max(0, Math.ceil(p * values.length) - 1));
  return values[index] ?? 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
