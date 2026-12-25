# Expo Voice

**A bilingual AI phone host that connects the guest phone line directly to a live kitchen pass.**

Elena answers the restaurant line in English or Spanish, takes takeout orders and reservations, and sends each ticket to a coursed kitchen pass. From there it is routed to station earpieces: Grill and Saute in English, Cold in Spanish. Allergy plates stay held until the station confirms receipt (`Oído` / `Heard`) **and** the chef verifies (`Verify allergy pickup`).

Built for the [Twilio Voice AI Hackathon](https://twilio.devpost.com/), Track 1: The Voice AI Agent. MIT licensed.

## Try it live (judge quickstart)

1. Open the public, read-only [Live Judge Pass](https://expo-voice.onrender.com/judge). No login is required.
2. Call **+1 (442) 291-7537** in English or Spanish.
   - Place a takeout order, and try mentioning a sesame allergy.
   - Or book, reschedule, or cancel a reservation, and add a special request such as a celebration or wine for the table.
3. Watch the ticket land on the Pass and route to Grill (EN), Saute (EN), and Cold (ES) in real time.

| Screen | URL | Access |
| --- | --- | --- |
| Judge Pass (read-only) | [/judge](https://expo-voice.onrender.com/judge) | Public |
| Health | [/health](https://expo-voice.onrender.com/health) | Public |
| Demo control room (Pass + POS simulator + push-to-talk earpieces + Reset Demo) | `/demo` | `DASHBOARD_TOKEN` |
| Pass, earpieces, kitchen, POS, Host Desk | `/pass`, `/earpiece`, `/kitchen`, `/pos`, `/` | `DASHBOARD_TOKEN` |

## Why Expo Voice

- **One line from guest to kitchen.** A phone takeout order becomes a kitchen ticket on the same pass as coursed dine-in tables from the POS simulator.
- **Coursed pacing.** Dine-in apps fire first. Mains fire when the apps are cleared. The chef can hold one table ("Hold table 12, still on apps"), and only that table's stations hear it.
- **Two-step allergy safety.** An allergy plate stays queued until the station confirms receipt (`Oído` / `Heard`). It is released only after the chef verifies it. Elena never tells a caller a dish is safe.
- **Bilingual by station.** Cold hears Spanish, including translated allergy callouts. Callers can speak English or Spanish, and Elena stays in the caller's language.
- **Host Desk privacy.** Kitchen views show only ticket items, allergies, timing, and the table or takeout label. Caller phone numbers, reservations, and guest lists stay on the token-protected Host Desk. The public `/judge` feed strips anything that looks like a phone number.

## Architecture

```mermaid
flowchart LR
  Caller[Guest phone call] --> PSTN[Twilio PSTN +1 442 291-7537]
  PSTN --> Voice["POST /voice<br/>X-Twilio-Signature verified"]
  Voice --> CR["Twilio ConversationRelay<br/>Deepgram nova-3-general + 48 menu hints<br/>Google Chirp3-HD EN / Neural2 ES"]
  CR -- "WebSocket, signature verified" --> Relay["/voice/relay"]
  Relay --> Gemini["Gemini streaming + tool calls"]
  Gemini --> Store["Persistent /var/data store<br/>reservations, orders, call reviews"]
  Gemini --> Pass["Live Kitchen Pass<br/>coursed tickets + allergy gate"]
  Pass --> Ears["Bilingual station earpieces<br/>Grill EN · Saute EN · Cold ES"]
  Pass --> Views["/demo · /judge · /pass<br/>live updates over SSE"]
```

## Verified engineering and test results

| Check | Result |
| --- | --- |
| Automated tests (`npm test`) | **117/117 passing** |
| Type check (`npx tsc --noEmit`) | **0 errors** |
| Deterministic order benchmark (`npm run bench`) | **1000/1000** exact on train seed `20261204`, **1000/1000** exact on held-out seed `20270125` (built-in host, text-level, not live audio) |
| Persisted live calls (`/api/calls/recent`) | **5 calls**, **43 recorded turns**, **23 turns with a spoken reply** |
| Reply latency on those 23 turns | **p50 1,482 ms**, average **2,075 ms**, fastest **771 ms** |
| Fallback turns | **0** |
| Live-call window | Dec 23, 2026 9:10 PM PT to Dec 24, 2026 1:39 PM PT |
| Webhook security | `X-Twilio-Signature` HMAC-SHA1 verified on `POST /voice` and on the ConversationRelay WebSocket handshake. Unsigned `POST /voice` returns 403. |
| Hosting | Render Starter with a 1 GB persistent disk mounted at `/var/data`, so reservations, orders, call reviews, and demo state survive deploys and restarts |

Latency is measured inside the app, from receiving the caller's transcript to finishing the reply. It does not include Twilio speech recognition or speech playback.

## What was built after December 1, 2026

All of Expo Voice was built after December 1, 2026. The repository was initialized on December 4, 2026. Work includes:

- Twilio ConversationRelay phone host (Elena) with tool calls for hours, menu, reservations, catering leads, messages, and transfers.
- Takeout ordering that sends tickets straight to the kitchen and quotes pickup in 15 to 30 minutes.
- Expo Kitchen: a coursed pass, bilingual station earpieces, chef push-to-talk, and two-step allergy verification.
- Live deployment on Render, then upgrades from real test calls: a less robotic Google Chirp3-HD voice, one consistent Spanish voice, smart turn detection, and background-voice filtering.
- Reservation lookup, rescheduling, and cancellation by phone, plus special requests saved to the reservation notes.
- A call recorder and batch call-review report.
- `X-Twilio-Signature` verification on HTTP webhooks and WebSocket upgrades, and 48 Deepgram menu hints.
- Persistent storage on a Render disk.
- Split-screen `/demo` with push-to-talk earpieces and Reset Demo, plus the public read-only `/judge` view.

## Run locally

Requires [Node.js 20+](https://nodejs.org).

```bash
npm run setup   # copies .env.example to .env and installs packages
npm test
npm run demo    # scripted calls on the built-in host, no keys needed
npm start       # http://127.0.0.1:4317
```

`RESTAURANT_CONFIG=restaurants/charcoal-service.yaml` runs the Charcoal Bar takeout line used on the live number. Other configs: `restaurants/mesa-verde.yaml` (reservations and catering) and `restaurants/burger-stand.yaml` (counter orders).

```bash
npm run demo:service   # one simulated dinner service on the pass, no Twilio
npm run bench          # deterministic order-accuracy benchmark
npm run review:calls   # batch report over recent recorded calls
```

### Environment

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Live model (default `gemini-flash-latest`). Without a key, the built-in host answers. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | Twilio credentials. The auth token also verifies `X-Twilio-Signature`. |
| `PUBLIC_BASE_URL` | Public `https` origin Twilio calls, with no trailing slash. |
| `DASHBOARD_TOKEN` | Protects the Host Desk, `/demo`, `/pass`, and the other staff screens. |
| `DATA_DIR` | Optional persistent directory (for example `/var/data`). Unset means local files or memory. |
| `SKIP_TWILIO_SIGNATURE`, `ALLOW_UNSIGNED_TWILIO` | Local-only bypasses for signature checks. Leave unset in production. |
| `CONVERSATION_RELAY_TTS_PROVIDER`, `CONVERSATION_RELAY_VOICE` | Elena's English voice. Defaults to Google `en-US-Chirp3-HD-Aoede`. |

### Point a Twilio number at it

1. Accept the ConversationRelay AI addendum in the Twilio Console.
2. Deploy to a host with HTTPS and secure WebSockets, and set `PUBLIC_BASE_URL`.
3. Set the number's voice webhook to `POST https://YOUR-HOST/voice`.

More detail: [ARCHITECTURE.md](ARCHITECTURE.md), [DEMO_SCRIPT.md](DEMO_SCRIPT.md), [SUBMISSION.md](SUBMISSION.md).
