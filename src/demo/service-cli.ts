import { createServer } from "node:http";
import { createToolModel } from "../agent/llm.js";
import { loadEnv } from "../env.js";
import { attachEarpiece } from "../earpiece/relay.js";
import { createApp } from "../server.js";
import { createKitchenNotifier } from "../ordering/kitchen.js";
import { SessionRegistry } from "../registry.js";
import { loadRestaurant } from "../restaurant.js";
import { createSmsSender } from "../sms.js";
import { Store } from "../store.js";
import { attachRelay } from "../voice/relay.js";
import type { ServiceDesk } from "../pass/service.js";

const env = loadEnv();
const base = `http://127.0.0.1:${env.port}`;

const health = await fetch(`${base}/health`).catch(() => null);
if (health?.ok) {
  const response = await fetch(`${base}/api/demo/service`, { method: "POST" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error(body.error ?? `The app is up but the service demo returned ${response.status}. Restart npm start so it has this build.`);
    process.exit(1);
  }
  console.log(`Pass is live at ${base}/pass`);
  const onPass = body.snapshot?.onPass?.length ?? 0;
  console.log(`Open tickets: ${body.snapshot?.open ?? 0}. Late: ${body.snapshot?.late ?? 0}. On the pass: ${onPass}.`);
} else {
  const restaurant = loadRestaurant(env.restaurantConfig);
  const store = new Store(env.storePath);
  const sms = createSmsSender(env);
  const app = createApp({ env, restaurant, store, sms, model: createToolModel(env), registry: new SessionRegistry() });
  const desk = app.get("desk") as ServiceDesk;
  desk.startClock();
  const server = createServer(app);
  attachRelay(server, { env, restaurant, store, model: createToolModel(env), registry: new SessionRegistry(), kitchen: createKitchenNotifier(env, sms), expo: desk.intake });
  attachEarpiece(server, () => desk.earpiece, env);
  server.on("error", (error: NodeJS.ErrnoException) => {
    console.error(error.code === "EADDRINUSE" ? `Port ${env.port} is already in use. Stop the other app, or run this again once it is free.` : error.message);
    process.exit(1);
  });
  server.listen(env.port, "0.0.0.0", () => {
    void fetch(`${base}/api/demo/service`, { method: "POST" }).then(async (response) => {
      const body = await response.json();
      console.log(`Pass is live at ${base}/pass`);
      console.log(`Open tickets: ${body.snapshot?.open ?? 0}. On the pass: ${body.snapshot?.onPass?.length ?? 0}.`);
      console.log("This Toast screen is a simulator. Leave this process running while you record.");
    });
  });
}
