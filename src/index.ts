import "dotenv/config";
import { createServer } from "node:http";
import { createToolModel } from "./agent/llm.js";
import { loadEnv, resolvedProvider } from "./env.js";
import { SessionRegistry } from "./registry.js";
import { loadRestaurant } from "./restaurant.js";
import { createApp } from "./server.js";
import { createKitchenNotifier } from "./ordering/kitchen.js";
import { createSmsSender } from "./sms.js";
import { Store } from "./store.js";
import { attachEarpiece } from "./earpiece/relay.js";
import type { EarpieceHub } from "./earpiece/hub.js";
import { attachRelay } from "./voice/relay.js";

const env = loadEnv();
const restaurant = loadRestaurant(env.restaurantConfig);
const store = new Store(env.storePath);
const sms = createSmsSender(env);
const notifier = createKitchenNotifier(env, sms);
const model = createToolModel(env);
const registry = new SessionRegistry();
const deps = { env, restaurant, store, sms, model, registry };
const app = createApp(deps);
const server = createServer(app);
const desk = app.get("desk") as { earpiece: EarpieceHub; intake: { accept(order: import("./pos/order.js").CanonicalOrder): void }; startClock: () => void };
desk.startClock();
attachRelay(server, { ...deps, kitchen: notifier, expo: desk.intake });
attachEarpiece(server, () => (app.get("desk") as { earpiece: EarpieceHub }).earpiece, env);

server.listen(env.port, "0.0.0.0", () => {
  const provider = resolvedProvider(env);
  console.log(`Expo Voice desk   http://127.0.0.1:${env.port}/`);
  console.log(`Earpiece          http://127.0.0.1:${env.port}/earpiece`);
  console.log(`Twilio voice URL  ${(env.publicBaseUrl ?? `http://127.0.0.1:${env.port}`) + "/voice"}`);
  console.log(`Restaurant        ${restaurant.name}`);
  console.log(`Host              ${provider === "local" ? "built-in (set an API key to use a live model)" : provider}`);
  console.log(`SMS               ${sms.configured ? "Twilio connected" : "not configured — approvals will not text anyone"}`);
  console.log(`Transfer          ${env.humanTransferNumber ?? "not set — the host will take a message"}`);
});
