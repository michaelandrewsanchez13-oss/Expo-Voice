# Devpost submission — Expo Voice

Track 1: The Voice AI Agent. Twilio Voice AI Hackathon, https://twilio.devpost.com/. Deadline January 25, 2027, 5:00 PM PT.

License: MIT (`LICENSE` at the repository root).

## What it does

Expo is the voice of the restaurant, front of house and back of house.

A guest calls Elena. She can answer hours and the menu, book a table after a read-back and a yes, or take a catering lead. The lead is scored, a follow-up text is drafted, and nothing is texted until the owner presses Approve. The dinner demo is one coursed service: dine-in tables order apps, mains, and dessert through the Toast simulator, and mid-service Elena takes a takeout call with a sesame allergy and a pickup time. Expo Kitchen routes each plate to grill, saute, or cold and speaks the fire into that cook's earpiece, English on grill and saute, Spanish on cold. Cold says "oído" or "heard," which confirms receipt only. An allergy plate stays held until the chef verifies it ("Verify allergy pickup"), and that verification releases it. The same tickets show on `/pass` in English, with course status and pickup times. The Toast screen is a simulator and does not call Toast. The chef's "Hold table 12, still on apps" reaches only that table's stations.

The owner desk lists that draft. Approve and send text delivers that exact message over Twilio SMS. Decline sends nothing. Approving twice does not send a second text. Every call keeps a transcript and a one-line outcome.

Allergy answers stay careful. The host says what the menu lists, says it cannot guarantee an allergen-free kitchen, and flags the request for the chef.

The earpiece is one Twilio ConversationRelay session per cook, not a shared conference. That is what lets Expo speak to cold without fry hearing it, and what brings the cook's "heard" back as text with low latency. A conference announcement is one-way. Raw media streams would mean running our own speech stack. The default voice is female, Google `en-US-Neural2-F`. One earbud is the recommendation: the other ear stays open for the line.

Charcoal Bar, the owner's Palm Desert konro room, is the kitchen in the repo. A 30-night simulation and a held-out set compare Expo scheduling with first-in-first-out. Ticket accuracy is 100% on both. Expo lands 99.6% of train-night plates inside 15 minutes. The single cold cook, not the konro, is what limits the room. A second simulation adds the earpieces: across 30 nights, 27 allergy answers, median 13 seconds, 95th percentile 55 seconds, 3 escalations to the sous. During 7–8 PM the busiest ear is the pass, at 4 messages in one minute. The cap is 8. No station went over it. These are simulated nights, not a live service.

An appendix mode takes counter orders for a fictional burger stand. It is not the video. A seeded benchmark runs 1,000 orders and a held-out 1,000. On the built-in host both sets are 100% exact. That number is text-level accuracy on the generator's phrasings, not a claim about real phone audio.

The sample restaurant is fictional: Mesa Verde, an upscale Californian bistro in Palm Desert. Hours, menu, policies, service area, and scoring live in `restaurants/mesa-verde.yaml`, so another restaurant is a config edit.

## Who it is for

Independent restaurants, and the private-chef and catering operators RevenueLabs already sells Expo to. Michael Sanchez, an Escoffier-trained chef, uses Expo as a sales desk that scores catering leads and drafts quotes the owner approves before anything is sent. Expo Voice is the phone half of that desk. The caller gets a personable host. The owner keeps the send button.

## How it uses Twilio

Twilio ConversationRelay places the guest call, turns speech into text, and speaks Elena with barge-in. The same product, on a second webhook, places one session per cook earpiece. The app's WebSocket answers `setup` and finished `prompt` turns, streams `text` tokens only to that station's socket, and sends `end` with `handoffData` when a guest should reach a person. The Connect `action` URL returns `<Dial>` to the host-stand number, or hangs up. Outbound calls to a cook's phone use the same earpiece TwiML with a station parameter.

Twilio Programmable SMS sends the follow-up, and only from the owner desk after approval. The phone conversation has no SMS client, so a model or a tool cannot text the guest on its own.

The live deployment uses Google Gemini (`gemini-flash-latest`). A self-hosted copy can bring its own model: Gemini, OpenAI, or Anthropic, selected with environment variables. Gemini uses a free Google AI Studio key and the OpenAI-compatible endpoint, default model `gemini-flash-latest`. The same tools run on a built-in host when no key is set, which is how the tests and the local simulator run.

## Testing access

Hosted demo: https://expo-voice.onrender.com (Render free tier, which sleeps after 15 minutes idle; health check at https://expo-voice.onrender.com/health).

Phone number: a live Twilio voice number is provisioned and wired to `POST https://expo-voice.onrender.com/voice` through Twilio ConversationRelay with Google voices. The number is not published in this public repo. Judges receive it in the Devpost submission, or on request. The live line uses Google Gemini (`gemini-flash-latest`).

Signed webhook testing has passed. The first live phone call has not been made yet.

The owner desk and the service screens (`/`, `/pass`, `/earpiece`, `/kitchen`, and `/pos`) require `DASHBOARD_TOKEN` and return 401 without it. Judges receive the access link with the testing number.

A judge can also run the calls locally, with no Twilio account or keys:

```bash
npm run setup
npm test
npm run demo
npm start
npm run demo:service
```

The pass is http://127.0.0.1:4317/pass and the Toast simulator is http://127.0.0.1:4317/pos.

Then open http://127.0.0.1:4317/ and press Run sample calls. Approve does not send a text until Twilio credentials are present.

Self-hosting your own copy: you need your own Twilio account and phone number, pointed at your own deployment. The setup steps are in the README.

## Video

Public YouTube link, under three minutes, live call in the first 15 seconds. Script: `DEMO_SCRIPT.md`.

## Optional architecture

`ARCHITECTURE.md`, with the sequence diagram from the README.
