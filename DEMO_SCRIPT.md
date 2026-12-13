# Demo video script — under 3 minutes

Record a real guest call, then the earpiece board. Judges are asked not to watch past 3 minutes, and the live call has to be on screen in the first 10 to 15 seconds. Cut tunnel setup, install, and any pause while a page loads.

The story is one sentence: Expo is the voice of the restaurant, front of house and back of house. Guest calls Elena, books a table, the table orders, Expo speaks into each cook's ear, the cook says heard, the chef pushes a note to cold.

Have a phone for the guest call and the earpiece board already open at `/earpiece`. The burger stand is an appendix. Leave it out of this cut.

## 0:00–0:20 — Elena, live

The restaurant phone rings.

**Elena:** Mesa Verde, this is Elena. I can help with hours, the menu, a table, or a private event.

**Caller:** Table for 4 next Friday at 7.

**Elena** asks for a name and a number, reads it back, and asks "Should I book it?"

**Caller:** Yes.

She gives the confirmation. That exchange has to feel finished before you leave the phone.

## 0:20–0:40 — the lead, still unsent

Stay on the call or start a second one.

**Caller:** I want to talk about catering a rehearsal dinner. Saturday, 24 guests, a house in Palm Desert, 85 dollars a person.

**Elena** says nothing goes out until the owner approves the text. Cut to the desk long enough to show the card still waiting. Do not press Approve unless the text will arrive on camera before the next scene. If you do press it, the text has to be the draft, and it has to arrive after the click.

## 0:40–1:30 — phone and POS, then the pass

With `npm start` already up, run `npm run demo:service` before you roll, or do it on camera if it is fast.

Open `/pass` on the TV. Table 8 is Elena's phone order: two wagyu, and the cucumber in red for sesame. Table 4 and table 12 are the Toast simulator, labeled POS. Table 15 is a walk-in. The header shows open tickets, the average, and the late count. The bottom rail is what has reached the pass.

Say: "Same menu. Phone and POS. Expo fires each plate to the cook who owns it. Konro hears it in Spanish. The pass screen stays in English."

If the caller on the live line says "¿Habla español?", Elena switches. That is a ConversationRelay language change, not a second phone number.

## 1:30–2:10 — the ears

Open `/earpiece`. Press **Play the peak** only if you still need a single fire. Otherwise stay on the rush.

Konro's column: "Fire table 12: two wagyu." and "Fire table 12: one tsukune."

Cold's column: "ALLERGY table 12, sesame, cucumber. Cold, answer back."

Say, while it's on screen: fry does not hear the allergy. The cucumber does not fire.

On cold, say or type `heard`. The plate releases.

## 2:10–2:30 — the chef, one station

Check only Cold. Push to talk, or type: "Slow down table 12, they're still on drinks."

Show fry's column. It does not get the note. Cold does.

If you have a second phone on the Twilio kitchen number, let that be the cold earbud and say "heard" out loud. Otherwise the browser voice is the stand-in. Say that it is the same hub either way.

## 2:30–2:45 — one safety line and the numbers

"One earbud. The other ear stays open for the person beside you."

Then, one breath: thirty simulated nights, every plate accounted for, allergy answers in a median of 13 seconds, three escalations to the sous, and no station over eight messages in a minute during the rush. It is a simulation.

## 2:45–3:00 — the picture, then stop

Hold the architecture diagram: guest line to Elena, one ConversationRelay session per earpiece, chef push-to-talk into the same hub.

"Twilio hears the guest and the cooks. Expo decides who is allowed to hear the next sentence."

End. Do not roll the burger stand.

## Appendix — counter orders, not the video

`restaurants/burger-stand.yaml`. Rio takes a takeout order, accepts a change, reads the total. The benchmark is 1,000 and 1,000 held-out, 100% exact ticket match, text only. Cut this only if you have a second video.

## Shot list

- Guest phone, so Elena's first sentence is audible in the first 15 seconds.
- Earpiece board with konro and cold both in frame.
- The heard, then the chef note landing on cold only.
- The diagram for the last ten seconds.
- No logos montage, no "welcome to our hackathon project."
