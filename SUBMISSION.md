# Devpost submission — Expo Voice

Track 1: The Voice AI Agent. Twilio Voice AI Hackathon, https://twilio.devpost.com/. Deadline January 25, 2027, 5:00 PM PT.

License: MIT (`LICENSE` at the repository root).

## What it does

Expo Voice answers a restaurant's phone. A guest can ask about hours, the address, parking, the menu, and prices. They can book a table: the host checks a seating cap, reads the party size, date, time, name, and phone back, and books only after a yes. A catering or large-party call becomes an Expo lead. The host collects the date, guest count, location, occasion, budget per person, dietary needs, and a callback number, scores the lead hot, warm, or cold, and writes a quote outline plus a follow-up text. The status is pending owner approval. The caller hears that nothing will be texted until the owner approves it.

The owner desk lists that draft. Approve and send text delivers that exact message over Twilio SMS. Decline sends nothing. Approving twice does not send a second text. Every call keeps a transcript and a one-line outcome.

Allergy answers stay careful. The host says what the menu lists, says it cannot guarantee an allergen-free kitchen, and flags the request for the chef.

Expo Kitchen is the third piece, for the owner's own room, Charcoal Bar in Palm Desert. It takes the expediter's job: route every plate to konro, fry, wok, cold, pastry, or bar; call the fires; keep a wave together; warn when a plate is about to miss a 15-minute promise; and refuse to lose, duplicate, or misroute a ticket. A 30-night simulation and a held-out set compare that scheduling with first-in-first-out. Accuracy is 100% on both. Expo lands 99.6% of train-night plates inside 15 minutes. The single cold cook, not the konro, is what limits the room. The write-up is explicit that these are simulated nights, not a live service.

A second mode, turned on in the restaurant file, takes counter orders. Desert Double Burgers is a fictional walk-up stand. The host builds items, sizes, and modifiers, accepts a change mid-order, offers fries once, reads the total, and only then prints a kitchen ticket. An optional webhook or SMS can notify the kitchen. A seeded benchmark runs 1,000 orders and a separate held-out 1,000 through that same conversation and scores the ticket exactly. On the built-in host both sets are 100% exact. That number is text-level accuracy on the generator's phrasings, not a claim about real phone audio.

The sample restaurant is fictional: Mesa Verde, an upscale Californian bistro in Palm Desert. Hours, menu, policies, service area, and scoring live in `restaurants/mesa-verde.yaml`, so another restaurant is a config edit.

## Who it is for

Independent restaurants, and the private-chef and catering operators RevenueLabs already sells Expo to. Michael Sanchez, an Escoffier-trained chef, uses Expo as a sales desk that scores catering leads and drafts quotes the owner approves before anything is sent. Expo Voice is the phone half of that desk. The caller gets a personable host. The owner keeps the send button.

## How it uses Twilio

Twilio ConversationRelay places the call, turns speech into text, and speaks the replies with barge-in. The app's WebSocket answers `setup` and finished `prompt` turns, streams `text` tokens with `interruptible` set, and sends `end` with `handoffData` when the caller should reach a person or the call is over. The Connect `action` URL returns `<Dial>` to the host-stand number, or hangs up.

Twilio Programmable SMS sends the follow-up, and only from the owner desk after approval. The phone conversation has no SMS client, so a model or a tool cannot text the guest on its own.

Bring your own model: OpenAI or Anthropic, selected with environment variables. The same tools run on a built-in host when no key is set, which is how the tests and the local simulator run.

## Testing access

Phone number: not provisioned in this workspace yet. After the steps in the README, put the Twilio number here so judges can dial it.

Until that number is live, a judge can run the calls locally:

```bash
npm run setup
npm test
npm run demo
npm start
```

Then open http://127.0.0.1:4317/ and press Run sample calls. Approve does not send a text until Twilio credentials are present.

The owner desk has no login when `DASHBOARD_TOKEN` is empty. Set a token before the tunnel is public, and share `/?token=...` with judges if you lock it.

## Video

Public YouTube link, under three minutes, live call in the first 15 seconds. Script: `DEMO_SCRIPT.md`.

## Optional architecture

`ARCHITECTURE.md`, with the sequence diagram from the README.
