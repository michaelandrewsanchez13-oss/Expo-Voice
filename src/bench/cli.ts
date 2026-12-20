import fs from "node:fs";
import path from "node:path";
import { repoRoot } from "../root.js";
import { generateOrders, heldOutSeed, trainSeed, burgerRestaurant } from "./generate.js";
import { runBench, type BenchReport } from "./run.js";

const restaurant = burgerRestaurant();
const train = generateOrders(restaurant, trainSeed(), 1000);
const heldOut = generateOrders(restaurant, heldOutSeed(), 1000);
const trainReport = { ...(await runBench(train, restaurant)), seed: trainSeed() };
const heldReport = { ...(await runBench(heldOut, restaurant)), seed: heldOutSeed() };
const dir = path.join(repoRoot, "bench/results");
fs.mkdirSync(dir, { recursive: true });
const summary = { train: publicReport(trainReport), heldOut: publicReport(heldReport), note: note() };
fs.writeFileSync(path.join(dir, "summary.json"), JSON.stringify(summary, null, 2));
fs.writeFileSync(path.join(dir, "summary.md"), markdown(trainReport, heldReport));
console.log(`Train seed ${trainSeed()}: ${(trainReport.accuracy * 100).toFixed(2)}% exact (${trainReport.exact}/${trainReport.count})`);
console.log(`Held-out seed ${heldOutSeed()}: ${(heldReport.accuracy * 100).toFixed(2)}% exact (${heldReport.exact}/${heldReport.count})`);
console.log(`Wrote ${path.join(dir, "summary.md")}`);
if (trainReport.failures.length) {
  console.log("\nFirst train failure:");
  console.log(trainReport.failures[0].errors.join("\n"));
  console.log(trainReport.failures[0].transcript.join("\n"));
}

function publicReport(report: BenchReport) {
  return {
    seed: report.seed,
    count: report.count,
    exact: report.exact,
    accuracy: report.accuracy,
    errors: report.errors,
    failures: report.failures,
  };
}

function note(): string {
  const llm = process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.GEMINI_API_KEY
    ? "An API key is present. This report is still the built-in host. Live-model orders are not part of the 1,000-call score."
    : "No OpenAI, Gemini, or Anthropic key was set, so the live model adapters were not scored.";
  return `Text-level accuracy on seeded synthetic orders. This is not a measure of real phone audio or open-ended speech. ${llm}`;
}

function markdown(trainReport: BenchReport, heldReport: BenchReport): string {
  return `# Order accuracy

${note()}

The built-in host runs every order through a full call: the order, any mid-order change, "that's it", one fries upsell when there is no side, a read-back with the total, and a yes. The kitchen ticket is compared to the structured order: item, quantity, modifiers, size, and total.

| Set | Seed | Orders | Exact | Accuracy |
| --- | ---: | ---: | ---: | ---: |
| Train | ${trainReport.seed} | ${trainReport.count} | ${trainReport.exact} | ${(trainReport.accuracy * 100).toFixed(2)}% |
| Held-out | ${heldReport.seed} | ${heldReport.count} | ${heldReport.exact} | ${(heldReport.accuracy * 100).toFixed(2)}% |

## Train errors

${errorTable(trainReport)}

## Held-out errors

${errorTable(heldReport)}

## Train failures

${failureBlock(trainReport)}

## Held-out failures

${failureBlock(heldReport)}
`;
}

function errorTable(report: BenchReport): string {
  const entries = Object.entries(report.errors);
  if (!entries.length) return "None.";
  return entries.map(([name, count]) => `- ${name}: ${count}`).join("\n");
}

function failureBlock(report: BenchReport): string {
  if (!report.failures.length) return "None.";
  return report.failures
    .slice(0, 15)
    .map((failure) => `### Order ${failure.id}\n\n${failure.errors.map((error) => `- ${error}`).join("\n")}\n\n\`\`\`\n${failure.transcript.join("\n")}\n\`\`\``)
    .join("\n\n");
}
