import fs from "node:fs";
import path from "node:path";
import { loadCharcoalMenu } from "../kitchen/menu.js";
import { runVoiceStudy } from "../earpiece/voiceSim.js";
import { repoRoot } from "../root.js";

const menu = loadCharcoalMenu();
const train = runVoiceStudy(menu, 30, 20261204);
const held = runVoiceStudy(menu, 10, 20270125);
const body = `${train.summary}\n\n## Held-out\n\n${held.summary.split("\n").slice(4, 7).join("\n")}\n`;
const dir = path.join(repoRoot, "sim/results");
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, "earpiece.md"), body);
const pack = (study: ReturnType<typeof runVoiceStudy>) =>
  study.nights.map((night) => ({
    seed: night.seed,
    ack: night.ack,
    escalations: night.escalations,
    maxPerMinute: night.maxPerMinute,
    hotStation: night.hotStation,
    overCap: night.overCap,
  }));
fs.writeFileSync(path.join(dir, "earpiece.json"), JSON.stringify({ train: pack(train), heldOut: pack(held) }, null, 2));
console.log(body);
const stuck = train.nights.some((night) => night.kitchen.audit().stuck > 0);
if (stuck) {
  console.error("A voice night left plates stuck");
  process.exit(1);
}
