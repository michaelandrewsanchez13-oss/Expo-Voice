import fs from "node:fs";
import path from "node:path";
import { loadCharcoalMenu } from "../kitchen/menu.js";
import { formatReport, runStudy } from "../kitchen/simulate.js";
import { repoRoot } from "../root.js";

const menu = loadCharcoalMenu();
const train = runStudy(menu, 30, 20261204);
const held = runStudy(menu, 10, 20270125);
const dir = path.join(repoRoot, "sim/results");
fs.mkdirSync(dir, { recursive: true });
const body = formatReport(menu, train, held);
fs.writeFileSync(path.join(dir, "summary.md"), body);
fs.writeFileSync(
  path.join(dir, "summary.json"),
  JSON.stringify({ train: { expo: train.expo, fifo: train.fifo }, heldOut: { expo: held.expo, fifo: held.fifo } }, null, 2),
);
console.log(body.split("\n").slice(0, 28).join("\n"));
for (const stats of [train.expo, train.fifo, held.expo, held.fifo]) {
  if (stats.lost || stats.duplicate || stats.misrouted || stats.stuck) {
    console.error(`${stats.policy} failed the ticket check`);
    process.exit(1);
  }
}
