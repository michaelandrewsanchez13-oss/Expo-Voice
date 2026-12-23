# Expo Voice

Expo is the voice of the restaurant, front of house and back of house.

A guest calls. Elena answers, books a table or takes a catering lead, and **nothing is texted until the owner presses Approve.** When that table orders, Expo Kitchen routes every plate and speaks the fire into that cook's earpiece. The cook says "heard" (or "oído") to confirm receipt, and on an allergy plate the chef's verification releases it. The chef can push a note to one station without the others hearing it.

This repo is the Track 1 entry for the [Twilio Voice AI Hackathon](https://twilio.devpost.com/) (deadline January 25, 2027). It is MIT licensed. See `LICENSE`.

The sample restaurant, **Mesa Verde**, is fictional: an upscale Californian bistro at 100 Citrus Row in Palm Desert. Swap it for a real restaurant by editing one YAML file.

## Live deployment

Expo Voice is hosted on Render at [https://expo-voice.onrender.com](https://expo-voice.onrender.com). It runs on the free tier, which sleeps after 15 minutes idle, so the first request after a quiet spell can take a minute to wake up. The health check is [https://expo-voice.onrender.com/health](https://expo-voice.onrender.com/health).

- **Phone:** a live Twilio voice number is provisioned, and its webhook is wired to `POST https://expo-voice.onrender.com/voice` through Twilio ConversationRelay with Google voices. No separate ElevenLabs account is used. The number is not published in this repo. It is given to judges in the Devpost submission, or on request.
- **Model:** the live line uses Google Gemini (`gemini-flash-latest`).
- **Access:** the owner desk and the service screens (`/`, `/pass`, `/earpiece`, `/kitchen`, and `/pos`) require `DASHBOARD_TOKEN` and return 401 without it. Judges get the access link with the testing number.
- **Testing so far:** signed webhook testing has passed, and unsigned requests to `POST /voice` are rejected with 403. The first live phone call has not been made yet.

To run your own copy instead, follow [Self-hosting your own copy](#self-hosting-your-own-copy-point-a-twilio-number-at-it) below. That needs your own Twilio account and phone number.

## If you run the restaurant

You do not need to read the code. Sit with someone technical for the install below, then use the desk yourself.

On a call, the host can:

1. Answer hours, the address, parking, dishes, and prices in short spoken sentences.
2. Take a reservation (party size, day, time, name, phone), check that the seating is open, read it back, and book it only after the caller says yes.
3. Hear a catering or large-party inquiry, collect the date, guest count, place, occasion, budget per person, dietary needs, and a callback number, then score it hot, warm, or cold.
4. Save a quote outline and a follow-up text marked **pending owner approval**. The caller is told that nothing is sent until you approve it.
5. Transfer to your host stand when someone asks, or take a message if that number is not set.
6. Keep a transcript and a one-line outcome for every call.

Allergy questions never get a guarantee. The host says what the menu lists, says it cannot promise an allergen-free kitchen, and flags the request for the chef.

### How a lead is scored

Points add up. The thresholds live in the restaurant file, so you can change them.

| Signal | Points |
| --- | --- |
| Budget at or above $50 per person | +3 |
| Budget at or above $35 and under $50 | +1 |
| 20 or more guests | +2 |
| 12 to 19 guests | +1 |
| Inside the Coachella Valley service area | +2 |
| Outside that area | -2 |
| Wedding, rehearsal, corporate, holiday, buyout, or gala | +1 |
| Caller is ready to book or asked for a quote | +2 |
| Event is within 14 days | +1 |

Hot is 6 or more, with a budget and a date, and not an out-of-area event under $50 a person. Warm is 3 to 5. Everything else is cold. A missing budget or date cannot be hot.

## Install

Your technical partner runs these from this folder. You need [Node.js 20 or newer](https://nodejs.org).

```bash
npm run setup
npm test
npm run demo
npm start
```

`npm run setup` copies `.env.example` to `.env` if you do not already have one, then installs packages. No API keys are required for the tests, the demo, or the desk.

Then open [the Mesa Verde desk](http://127.0.0.1:4317/). The first screen is empty until a call comes in. Press **Run sample calls** to hear what a Friday reservation and a rehearsal-dinner inquiry look like. The catering card stays under **Needs you** until you approve it.

## Try a call without a phone

```bash
npm run demo
```

That plays two full calls with the built-in host: a reservation, then a catering lead. Both must finish or the command fails.

To type a call yourself:

```bash
npm run sim
```

`/quit` hangs up. Add `--llm` after the script name (`npm run sim -- chat --llm`) once an API key is in `.env`. Scripted `npm run demo` stays on the built-in host so it does the same thing every time.

## Appendix: counter orders

Desert Double Burgers is a fictional walk-up stand in `restaurants/burger-stand.yaml`. Set `RESTAURANT_CONFIG` to that file and restart. Rio takes a takeout or drive-thru order: items, quantities, sizes, and modifiers. A caller can change the order before the end ("no onions on the second one", "make that two"). Rio offers fries once, and only when the order has no side yet, then reads the full ticket and the total. The kitchen ticket is saved after a yes. Set `KITCHEN_WEBHOOK_URL` or `KITCHEN_SMS_NUMBER` if the kitchen should get a copy. That path does not text the guest.

```bash
npm run bench
```

The benchmark speaks 1,000 generated orders, then 1,000 from a held-out seed, through the same call and compares each ticket to the structured order (item, quantity, modifiers, size, total). Built-in host: **100% exact** on train seed `20261204` (1000/1000) and **100% exact** on held-out seed `20270125` (1000/1000). Details are in `bench/results/summary.md`. This measures text accuracy on those phrasings, not live audio. No model key was set for this run, so the live adapters were not scored.

## The owner desk

[http://127.0.0.1:4317/](http://127.0.0.1:4317/) shows leads waiting for you, reservations, and call transcripts.

**Approve and send text** sends the draft you are looking at, through Twilio, to the number the caller gave. It does not write a new message. **Decline** keeps the lead and sends nothing. Approving twice does not send a second text.

Until Twilio is connected, Approve stays in the queue and the desk says so. Set `DASHBOARD_TOKEN` in `.env` before anyone else can open the link. The desk will tell you if that token is still blank.

## Self-hosting your own copy: point a Twilio number at it

These steps are for running your own copy. They need your own Twilio account and phone number. The hosted demo above is already connected to its own number.

Twilio hears the caller and speaks the replies ([ConversationRelay](https://www.twilio.com/docs/voice/conversationrelay)). This app decides what to say and which tools to use.

1. Create a [Twilio account](https://www.twilio.com/try-twilio) and buy a voice-capable phone number.
2. In the console, open **Voice > Settings > General** (or Privacy) and accept the predictive and generative AI addendum. ConversationRelay will not connect until you do.
3. In `.env`, set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_PHONE_NUMBER` (the number you bought, like `+17605550100`).
4. Set `HUMAN_TRANSFER_NUMBER` to the host stand. If you leave it blank, the agent takes a message instead of transferring.
5. Set `DASHBOARD_TOKEN` to a long random string.
6. Start the app: `npm start`.
7. Expose it with a tunnel. [ngrok](https://ngrok.com/) is the usual choice:

   ```bash
   ngrok http 4317
   ```

   Copy the `https://` address, with no trailing slash, into `PUBLIC_BASE_URL`, and restart `npm start`.
8. Set `SKIP_TWILIO_SIGNATURE=false` so random clients cannot hit the voice webhook.
9. On the Twilio number, set the voice webhook to `POST https://YOUR-TUNNEL/voice`.
10. Call the number. The first words should be Elena's greeting. Press 0 to ask for the host stand.

The same `.env` values are what send an approved follow-up text. The sender is `TWILIO_PHONE_NUMBER`.

For a host you leave running, any Node host works: a small VM, Render, Fly, or Railway. It must accept HTTPS on `/voice` and secure WebSockets on `/voice/relay`. Set `PUBLIC_BASE_URL` to that origin. ConversationRelay will not connect to a `ws://` address.

## Choose a model

`LLM_PROVIDER=auto` uses OpenAI when `OPENAI_API_KEY` is set, otherwise Gemini when `GEMINI_API_KEY` is set, otherwise Anthropic when `ANTHROPIC_API_KEY` is set, otherwise the built-in host. Force one with `local`, `openai`, `gemini`, or `anthropic`.

| Variable | Purpose |
| --- | --- |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | OpenAI tool calling. Default model `gpt-4o-mini`. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Google Gemini through the OpenAI-compatible endpoint `https://generativelanguage.googleapis.com/v1beta/openai/`. Default model `gemini-flash-latest`, which is the flash model used for live calls. A free Google AI Studio key is enough. |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | Anthropic tool calling. Default model `claude-sonnet-4-5`. |

The built-in host and the live models share the same tools: hours, menu, availability, reservations, leads, counter orders, chef flags, transfer, and messages. A live model is what you want on the real phone line. The built-in host is what the tests and `npm run demo` run, so the restaurant flows work with no key.

## Onboard another restaurant

Copy `restaurants/mesa-verde.yaml` and point `RESTAURANT_CONFIG` at the copy. The file holds the name, the greeting, hours, menu, prices, allergens, service area, seating cap, and the scoring thresholds. Add an `ordering` block, as in the burger stand file, to turn on counter orders. There are no secrets in it. Restart the app after you save.

Parties larger than `policies.maxPartyOnPhone` (8 at Mesa Verde) are treated as private events, not as a normal reservation.

## One screen for service

Elena, the Toast simulator, and the pass share the demo line in `restaurants/demo-kitchen.yaml`: grill, saute, and cold. Dine-in checks are coursed. A takeout call and a POS check land on the same board. Reservations and catering leads are unchanged.

```bash
npm start
npm run demo:service
```

Then open [the pass](http://127.0.0.1:4317/pass). It is laid out for a TV or a tablet and still readable on a phone. Tickets update over a live stream. Green, amber, and red are the 15-minute clock. Each line shows its station, the cook holding it, and an allergy in red. The rail at the bottom is what is sitting on the pass.

[The POS simulator](http://127.0.0.1:4317/pos) is labeled as a simulator. It posts a Toast-style order JSON through `src/pos/toastAdapter.ts`. It does not call Toast. A real Toast webhook can implement the same adapter later.

`npm run demo:service` plays one dinner service with no Twilio: coursed POS tables, Elena's takeout call with a sesame allergy and a pickup time, English fires to grill and saute, Spanish to cold, `oído` as receipt only, chef verification before the allergy plate releases, then table 4's mains, then a hold that reaches only table 12's stations. To take that takeout call on a real line, set `RESTAURANT_CONFIG=restaurants/charcoal-service.yaml`. The 30-night kitchen simulation still uses `restaurants/charcoal-bar.yaml`.

## Expo Kitchen earpiece

Charcoal Bar is the owner's Palm Desert draft: Japanese-inspired, cooked on a binchotan konro. The menu and wine list are in `restaurants/charcoal-bar.yaml`. Food prices are placeholders. The pass is [the kitchen board](http://127.0.0.1:4317/kitchen). The earpieces are [the station board](http://127.0.0.1:4317/earpiece).

Each cook wears **one earbud** and stays on a live call. Expo speaks only that station's fires, pickups, and at-risk warnings. All-hands (an 86, a VIP, a big party) go to every ear. An allergy goes to the stations touching that plate, the pass, the sous, and the chef, and the plate stays held until the station says "heard" or "oído" and the chef verifies it ("Verify allergy pickup"). "Heard" only confirms receipt. It does not release the plate. A missed allergy repeats at 20 seconds and escalates to the sous at 40. The chef can type or push-to-talk a note to one station, several, or everyone. Before service, Expo reads each station its part of the lineup: who is on, prep, VIPs, specials, and the 86 list.

One ear stays open. Expo does not replace a spoken "hot" or the person beside you.

### Why one ConversationRelay session per earpiece

A conference announcement is one-way, and a conference coach channel is a whisper into one leg, not a place to parse "heard" or "eighty-six karaage." Raw Media Streams would make this app run its own speech-to-text and text-to-speech. ConversationRelay already does both, with barge-in, and it starts speaking as soon as we send a `text` token. One session per phone means konro never hears cold's fires. All-hands is the same sentence, spoken in that station's language. Konro and the bar are Spanish in `restaurants/charcoal-bar.yaml` (`language: es`). The pass screen stays English. Dish names stay as the kitchen says them (`wagyu`, `tsukune`). Allergies are translated (`sésamo`, `pescado`).

Elena starts in English. If the caller speaks Spanish or asks for it, the phone session switches with a ConversationRelay `language` message (`ttsLanguage` `es-US`). Speech recognition stays on `multi` so a later "English, please" can switch back.

## ElevenLabs

Set `EXPO_TTS_PROVIDER=ElevenLabs` and the voice ids `ELENA_VOICE_EN`, `ELENA_VOICE_ES`, `EXPO_TTS_VOICE`, and `EXPO_VOICE_ES`. The app appends `-v4` when you paste a bare id. You do not create an ElevenLabs account and you do not put an ElevenLabs API key in `.env`. Twilio ConversationRelay calls ElevenLabs for you. The [ConversationRelay TwiML reference](https://www.twilio.com/docs/voice/twiml/connect/conversationrelay) takes `ttsProvider="ElevenLabs"` and a voice id, and the [voice guide](https://www.twilio.com/docs/voice/conversationrelay/voice-configuration) is how you pick that id. Voice minutes are billed on the Twilio account, separate from the Conversation Relay per-minute charge ([Twilio conversational AI pricing](https://www.twilio.com/en-us/products/conversational-ai/pricing)). Leave the ids blank, or set `EXPO_TTS_PROVIDER=Google`, and Expo uses Google Neural2 instead.

```mermaid
flowchart LR
  Guest[Guest phone] --> Front[ConversationRelay guest line]
  Front --> Elena[Elena]
  Konro[Konro earbud] --> Ears[One ConversationRelay per station]
  Cold[Cold earbud] --> Ears
  Ears --> Hub[Expo earpiece hub]
  Elena --> Desk[Owner desk]
  Chef[Chef push to talk] --> Hub
  Hub --> Ears
```

### Demo with no Twilio account

```bash
npm start
```

Open [the earpiece board](http://127.0.0.1:4317/earpiece). Press **Play the peak**. Konro hears the wagyu. Cold hears the sesame allergy and does not fire it. Type `heard` on cold. Press the chef channel, check only Cold, and send "Slow down table 12, they're still on drinks." Fry's column stays quiet. The browser speaks new lines in a female voice when it has one, and the text log is the fallback. Open [just konro](http://127.0.0.1:4317/earpiece/konro) and [just cold](http://127.0.0.1:4317/earpiece/cold) in two tabs if you want one device per station.

```bash
npm run sim:earpiece
```

Thirty simulated nights, seed `20261204`. Cooks answer a sampled 4–14 seconds after an allergy, 20% miss the first call, and 15% never answer until the sous does. This is a simulation, not a recording of a line. Results in `sim/results/earpiece.md`:

- 27 allergy answers. Median **13s**, 95th percentile **55s** (that tail is the sous picking up a missed ack).
- **3** escalations to the sous.
- Busiest ear in the 7–8 PM hour: the pass, at **4** messages in one minute. Cap is 8. No station went over it. Held-out (10 nights): median 12s, 0 escalations, pass still at 4.

```bash
npm run sim:kitchen
```

That earlier study is the expediter against first-in-first-out, without the earpiece delay. Ticket accuracy is 100% on both. On 30 train nights Expo gets 99.6% of plates out within 15 minutes (average 5m 36s, 95th 10m 8s). First-in-first-out gets 99.9% (average 4m 46s, 95th 8m 54s). Expo waits so a wave lands together. The limit is one cold cook, about a 5 minute wait before fire. Staff two on cold before adding seats. Details in `sim/results/summary.md`.

### Live phones (self-hosting your own copy)

1. Twilio account, a voice number, and the ConversationRelay AI addendum accepted in the console.
2. `.env`: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `PUBLIC_BASE_URL` (https tunnel, no trailing slash), `SKIP_TWILIO_SIGNATURE=false`, `EXPO_TTS_VOICE=en-US-Neural2-F`.
3. `npm start`. The tunnel must serve HTTPS and secure WebSockets.
4. On the Twilio number, set the voice webhook to `POST https://YOUR-TUNNEL/earpiece/voice` for a cook line. The guest line stays `POST https://YOUR-TUNNEL/voice`. Use a second Twilio number for the kitchen if you want both at once, both pointing at this same app with those two paths.
5. A cook dials the kitchen number and says "cold", or you open the earpiece board, type their mobile, pick the station, and press **Call this earpiece**. That outbound call requests `POST /earpiece/voice?station=cold`.
6. Expo greets that station and then speaks only its queue. The cook says "heard", "need two minutes on table 8", "eighty-six karaage", "refire table 4 crudo", or "behind." An 86 updates the board and the list the voice host can read at `GET /api/earpiece/state`.

```bash
npm run sim:kitchen
```

That runs 30 seeded nights and 10 held-out nights, once with Expo and once with first-in-first-out. Ticket accuracy is 100% on both: lost 0, duplicate 0, misrouted 0. On the 30 train nights (about 66 covers a night) Expo gets 99.6% of plates out within 15 minutes, average 5m 36s, 95th percentile 10m 8s. First-in-first-out gets 99.9%, average 4m 46s, 95th percentile 8m 54s. Expo is a little slower because it waits so a wave hits the pass together. The held-out nights are 98.7% and 99.4%. The station that limits covers is cold, one garde manger, with about a 5 minute wait before fire. Konro at 14 sticks is not the limit in this mix. Staff a second cold cook before adding seats. This is a simulation, not a record of live service. Details are in `sim/results/summary.md`.

## How a call moves

```mermaid
sequenceDiagram
  participant Caller
  participant Twilio
  participant Expo as Expo Voice
  participant Model as Gemini, OpenAI, or Anthropic
  participant Desk as Owner desk

  Caller->>Twilio: Dials the restaurant
  Twilio->>Expo: POST /voice
  Expo-->>Twilio: ConversationRelay WebSocket
  Twilio->>Expo: setup, then each finished caller turn
  Expo->>Model: Short prompt plus tools
  Model-->>Expo: Speech, or a tool call
  Expo->>Expo: Check seats, score a lead, write the call log
  Expo-->>Twilio: Text tokens, interruptible
  Twilio-->>Caller: Spoken reply
  Note over Expo,Desk: The lead stays pending. The call path cannot send SMS.
  Desk->>Expo: Owner presses Approve
  Expo->>Twilio: SMS of the exact draft
  Twilio-->>Caller: Follow-up text
```

A transfer sends ConversationRelay an `end` message. Twilio posts `HandoffData` to `/voice/relay-action`, and the app returns `<Dial>` to `HUMAN_TRANSFER_NUMBER`.

More detail is in [ARCHITECTURE.md](ARCHITECTURE.md). The recording script is [DEMO_SCRIPT.md](DEMO_SCRIPT.md). The Devpost paste is [SUBMISSION.md](SUBMISSION.md).

## Tests

```bash
npm test
```

They cover a Friday hours question, a closed Monday, parking, a full reservation with read-back, a full seating that offers another time, a hot catering lead that is not texted, warm and cold scores, a transfer, a message when no host number is set, an allergy answer that never says the dish is safe, a counter order with a mid-order change, 200 train and 200 held-out order calls, both model adapters, ConversationRelay TwiML, and the approve button.

## Demo video

Judges should see a live call in the first 15 seconds. [DEMO_SCRIPT.md](DEMO_SCRIPT.md) is the three-minute script. Record it after the Twilio number answers, post it publicly on YouTube, and put the link in the Devpost form. Trim setup and dead air. The written story belongs in [SUBMISSION.md](SUBMISSION.md), not in the video.

## What judges need to call

The hosted demo is live on Render, and a Twilio voice number is provisioned and wired to it. The number is not published in this repo. Judges receive it, with the access link for the token-protected screens, in the Devpost submission or on request. Signed webhook testing has passed. The first live phone call has not been made yet. Record the video ([DEMO_SCRIPT.md](DEMO_SCRIPT.md)) once that call works, and put the YouTube link in the Devpost form. [SUBMISSION.md](SUBMISSION.md) is the form text.

### Self-hosting your own copy

Anyone running their own copy needs:

- Their own Twilio account, with the ConversationRelay AI addendum accepted.
- Their own Twilio phone number, with the voice webhook set to `POST /voice` on their own deployment.
- `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_PHONE_NUMBER` in `.env`.
- A Google Gemini API key (`GEMINI_API_KEY`, free from Google AI Studio) for the live model, or an OpenAI or Anthropic key. Without a key, the built-in host answers.
- `HUMAN_TRANSFER_NUMBER` if transfers should ring a person.
- A public `https` and `wss` origin (Render or another host, or `ngrok` for testing) in `PUBLIC_BASE_URL`.
- `DASHBOARD_TOKEN` set, and `SKIP_TWILIO_SIGNATURE=false`.
