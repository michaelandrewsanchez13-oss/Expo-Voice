# Architecture

Expo Voice is one Node process. Twilio owns the audio. This process owns the conversation, the book, and the owner's approval.

## Pieces

| Piece | Role |
| --- | --- |
| `POST /voice` | Returns ConversationRelay TwiML. English TTS at the start, Spanish declared beside it, Deepgram `multi` so a Spanish caller can be detected, barge-in on, press 0 detected. ElevenLabs when voice ids are set, otherwise Google. |
| `WebSocket /voice/relay` | `setup` opens a call log. A `prompt` with `last: true` is one caller turn. `interrupt` keeps only the words the caller heard. `text` tokens go back with `interruptible` and `preemptible`. |
| `POST /voice/relay-action` | ConversationRelay posts `HandoffData` here. A live-agent handoff returns `<Dial>` to `HUMAN_TRANSFER_NUMBER`. Anything else hangs up. |
| Restaurant YAML | Hours, menu, allergens, service area, seating cap, scoring. Loaded at startup. |
| Tools | Hours, menu search, availability, create reservation, create Expo lead, flag for the chef, transfer, take message. Reservations and leads require an explicit yes. |
| Model | OpenAI, Gemini (OpenAI-compatible), or Anthropic tool calling, or the built-in host when no key is set. Same tool list either way. |
| JSON store | Reservations, leads, messages, call logs. `data/store.json`. |
| Owner desk | Server-rendered. Approve calls Twilio SMS with the stored draft. Decline does not. |
| Simulator | `npm run demo` runs the reservation script and the catering script through the same session code, without Twilio. |

## Call path has no SMS client

`create_expo_lead` writes `status: pending_owner_approval`, a quote outline, and `followUpText`. It returns `smsSent: false`. The tool context does not include a Twilio client. The only sender is `approveLead`, used by the desk after a click. A second approve finds `approved_sent` and does not send again. If Twilio is not configured, the lead stays pending.

## Scoring

Deterministic, in `src/agent/scoring.ts`, from the thresholds in the restaurant file. The model does not invent the temperature. Hot requires a score of at least 6, a budget, a date, and it is forced cold when the event is outside the service area and the budget is under the hot threshold. A missing budget or date cannot be hot.

## Latency and interruption

ConversationRelay plays `welcomeGreeting` as soon as the socket connects, so the app does not spend a model round trip on hello. Later replies are short by instruction. OpenAI streams tokens into the socket as they arrive. An `interrupt` message stops further tokens and rewrites the transcript, and the model history, to `utteranceUntilInterrupt`. A transfer waits for a short playback estimate, then sends `end`, so the goodbye is not cut off. `handoffData` is a JSON string, which is what ConversationRelay expects.

## Signature checks

`SKIP_TWILIO_SIGNATURE` defaults to true so the desk and the simulator run with an empty `.env`. Set it to false when `PUBLIC_BASE_URL` is the URL Twilio calls. HTTP webhooks use `X-Twilio-Signature`. The WebSocket handshake uses the same check.

```mermaid
flowchart LR
  Caller[Caller] --> Twilio[Twilio voice]
  Twilio --> Relay[ConversationRelay]
  Relay --> App[Expo Voice]
  App --> Tools[Reservation and lead tools]
  Tools --> Store[(JSON store)]
  App --> Model[OpenAI, Gemini, or Anthropic]
  Owner[Owner desk] --> Store
  Owner --> Sms[Twilio SMS]
  Sms --> Caller
```

## Counter orders

When the restaurant file has `ordering.enabled`, the host can take a takeout or drive-thru order. The built-in host parses items, sizes, and modifiers, applies a correction before the order is closed, upsells fries once if there is no side, and calls `submit_order` only after the caller agrees to the read-back. The tool prices the ticket from the config and stores it. `KITCHEN_WEBHOOK_URL` and `KITCHEN_SMS_NUMBER` are optional copies for the kitchen. They are not guest messages, and they do not skip owner approval on catering texts.

`npm run bench` generates 1,000 orders from seed `20261204` and 1,000 from held-out seed `20270125`, runs each through that call, and writes `bench/results/summary.md`. Exact match means the ticket's item, quantity, modifiers, size, and total agree with the structured order. The current built-in host score is 100% on both seeds. That is text in, ticket out, on the generator's phrasing list. It is not an audio test.

## Earpieces

Each cook's phone is its own ConversationRelay session on `POST /earpiece/voice` and `WebSocket /earpiece/relay`. The hub keeps a log per station and a queue per ear. Fires, pickups, and timers go to that station and the pass. An 86, a VIP, and a big party go to every ear. An allergy goes to the stations on that plate, plus pass, sous, and exec, and the plate stays queued until "heard." Unacked allergies repeat at 20 seconds and escalate to the sous at 40. The chef's typed or spoken note is targeted. Routine lines in the same moment are batched. Expo does not send the next line while that cook is mid-reply. Urgent lines jump the queue.

One session per person is the targeting mechanism. A conference announcement cannot carry the cook's answer. A raw media stream would mean a separate speech stack. ConversationRelay already returns a finished `prompt` and plays `text` tokens, so the expediter stays the thing that decides the words.

The browser board at `/earpiece` is the same hub with speech synthesis and a text box. Outbound `calls.create` is used only when Twilio credentials are set. Each station has `language: en` or `language: es` in the kitchen file. Expo translates that station's ticket callouts and leaves the pass screen in English. TTS is ElevenLabs through ConversationRelay when `ELENA_VOICE_EN`, `ELENA_VOICE_ES`, `EXPO_TTS_VOICE`, and `EXPO_VOICE_ES` are set. No ElevenLabs API key is stored here. Twilio bills the voice. Google Neural2 is the fallback. A `language` WebSocket message switches Elena's TTS when the caller speaks Spanish or asks for it. One earbud: the other ear stays open.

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

## Onboarding

A new restaurant is a YAML file: identity, spoken address, hours, menu with allergen lists, service-area cities, seats per seating, and the score thresholds. The voice webhook does not change.
