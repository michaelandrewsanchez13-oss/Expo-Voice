import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import "dotenv/config";
import { createToolModel } from "../agent/llm.js";
import { CallSession } from "../agent/session.js";
import { loadEnv } from "../env.js";
import { loadRestaurant } from "../restaurant.js";
import { Store } from "../store.js";
import { runScenario, scenarioSucceeded, type ScenarioName } from "./run.js";

const env = loadEnv();
const restaurant = loadRestaurant(env.restaurantConfig);
const store = new Store(env.storePath);
const command = process.argv[2] ?? "chat";
const useLlm = process.argv.includes("--llm");
const model = useLlm ? createToolModel(env) : null;

if (command === "chat") {
  await chat();
} else if (command === "reservation" || command === "catering" || command === "all") {
  const names: ScenarioName[] = command === "all" ? ["reservation", "catering"] : [command];
  let failed = false;
  for (const name of names) {
    const run = await runScenario(name, {
      restaurant,
      store,
      transferNumber: env.humanTransferNumber,
      model,
    });
    printRun(run.session.call.transcript, restaurant.hostName);
    const ok = scenarioSucceeded(run);
    console.log(`\n${ok ? "OK" : "FAILED"} ${name}: ${run.session.call.summary}\n`);
    if (!ok) failed = true;
  }
  process.exit(failed ? 1 : 0);
} else {
  console.error("Usage: npm run sim -- [chat|reservation|catering|all] [--llm]");
  process.exit(1);
}

function printRun(transcript: { role: string; text: string }[], hostName: string): void {
  for (const turn of transcript) {
    const who = turn.role === "assistant" ? hostName : "Caller";
    console.log(`${who}: ${turn.text}\n`);
  }
}

async function chat(): Promise<void> {
  const session = new CallSession({
    restaurant,
    store,
    model,
    transferNumber: env.humanTransferNumber,
    source: "simulator",
  });
  const provider = model ? model.provider : "built-in host";
  console.log(`Expo Voice simulator (${provider}). Type /quit to hang up.\n`);
  console.log(`${restaurant.hostName}: ${restaurant.greeting}\n`);
  const rl = readline.createInterface({ input, output });
  try {
    while (true) {
      const line = (await rl.question("You: ")).trim();
      if (!line) continue;
      if (line === "/quit") break;
      const result = await session.say(line);
      console.log(`\n${restaurant.hostName}: ${result.text}\n`);
      if (result.handoff) console.log(`(call handoff: ${result.handoff.reasonCode})\n`);
    }
  } finally {
    session.finish();
    rl.close();
  }
}
