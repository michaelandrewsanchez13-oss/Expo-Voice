# Demo video script — under 3 minutes

One continuous dinner service. Judges should see the live takeout call in the first 15 seconds. Cut tunnel setup, install, and any pause while a page loads.

Have `/pass` open on the TV, `/earpiece` ready, and the Toast simulator labeled as a simulator. `npm start` should already be running. `npm run demo:service` plays this same rush with no Twilio if you need the board filled before you roll.

The line is exactly grill (Luis, English), saute (Aiko, English), and cold (Priya, Spanish). Elena is the one voice in every ear. The pass screen stays in English.

## 0:00–0:30 — coursed pass, then the live takeout call

Open on `/pass`. Table 4 and table 12 are already on the board from the Toast simulator. Each card shows the course line: apps firing, mains held.

Within the first 15 seconds, the restaurant phone rings.

**Elena:** Charcoal Bar, this is Elena. I can take a takeout order, or help with hours and the menu.

**Caller:** Takeout, pickup at 7:30. One smashed cucumber. Sesame allergy.

Elena reads the order back, flags the sesame, and waits for a yes. She does not say the plate is safe.

**Caller:** Yes.

She puts the ticket on the line for pickup at 7:30.

## 0:30–1:00 — the takeout ticket lands

Stay on the pass. The takeout card appears with the pickup time. The cucumber is in red for sesame and stays queued. Table 12 is still on apps.

Say: "Dine-in is coursed. Takeout fires to the pickup time. Same line."

## 1:00–2:00 — Elena fires the line, cold answers, the next course fires

Cut to `/earpiece`.

Grill and saute hear English: "Fire table 4: …" and "Fire table 12: …"

Cold hears Spanish: "ALERGIA … sésamo, cucumber. frío, contesta."

The cucumber does not fire. On cold, say or type `oído` (or `heard`). That only confirms receipt. The plate stays held. The chef then says "Verify allergy pickup." Only after that verification does the plate release. This is not a claim that the dish is allergen-free.

Then clear table 4's apps, from the pass button or by calling the apps. The mains fire: English to grill for the wagyu, English to saute for the ramen.

## 2:00–2:40 — the chef hold reaches only that table

On the chef channel, or the pass button, say: "Hold table 12, still on apps."

Table 12's apps are on saute and cold. Those two ears get the hold. Cold hears "Espera mesa 12, siguen en las entradas." Grill does not hear it.

If you have a second phone on the kitchen number, let that be the cold earbud. Otherwise the browser voice is the stand-in. Say that it is the same hub either way.

## 2:40–3:00 — numbers, then the picture

One breath: thirty simulated nights on the Charcoal Bar konro room, every plate accounted for, allergy answers in a median of 13 seconds, and no station over eight messages in a minute during the rush. It is a simulation.

Hold the architecture diagram: guest line to Elena, one ConversationRelay session per earpiece, chef push-to-talk into the same hub.

"Twilio hears the guest and the cooks. Expo decides who is allowed to hear the next sentence."

End.

## Shot list

- Pass screen with coursed tables, and Elena's takeout call audible in the first 15 seconds.
- Takeout card with pickup time and the sesame cucumber still queued.
- Grill and saute in English, cold in Spanish, then `oído`.
- Table 4 mains firing after the apps are cleared.
- The hold landing on table 12's stations only.
- The diagram for the last ten seconds.
