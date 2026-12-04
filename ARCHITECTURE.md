# Architecture

Expo Voice is one Node process. Twilio owns the audio. This process owns the conversation, the book, and the owner's approval.

## Pieces

| Piece | Role |
| --- | --- |
| `POST /voice` | Returns ConversationRelay TwiML. Google Neural2 voice, Deepgram transcription, barge-in on, press 0 detected. |
| `WebSocket /voice/relay` | `setup` opens a call log. A `prompt` with `last: true` is one caller turn. `interrupt` keeps only the words the caller heard. `text` tokens go back with `interruptible` and `preemptible`. |
| `POST /voice/relay-action` | ConversationRelay posts `HandoffData` here. A live-agent handoff returns `<Dial>` to `HUMAN_TRANSFER_NUMBER`. Anything else hangs up. |
| Restaurant YAML | Hours, menu, allergens, service area, seating cap, scoring. Loaded at startup. |
| Tools | Hours, menu search, availability, create reservation, create Expo lead, flag for the chef, transfer, take message. Reservations and leads require an explicit yes. |
| Model | OpenAI or Anthropic tool calling, or the built-in host when no key is set. Same tool list either way. |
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
  App --> Model[OpenAI or Anthropic]
  Owner[Owner desk] --> Store
  Owner --> Sms[Twilio SMS]
  Sms --> Caller
```

## Onboarding

A new restaurant is a YAML file: identity, spoken address, hours, menu with allergen lists, service-area cities, seats per seating, and the score thresholds. The voice webhook does not change.
