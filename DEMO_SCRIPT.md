# Demo video script — under 3 minutes

Record a real call to the Twilio number. Judges are asked not to watch past 3 minutes, and the live call has to be on screen in the first 10 to 15 seconds. Cut tunnel setup, install, and any pause while a page loads. Say who it is for in one line, then get out of the way.

Have two phones, or one phone and a screen recording of the desk. The desk is already open at `/` before you hit record. The sample lead can be there, or you can let the live catering call create it.

## 0:00–0:15 — live call, no preamble

The restaurant phone rings. Answer is immediate.

**Elena:** Mesa Verde, this is Elena. I can help with hours, the menu, a table, or a private event.

**Caller:** What time are you open on Friday?

**Elena:** Friday we're open for dinner from 5 PM to 10:30 PM.

That exchange must finish inside the first 15 seconds. Do not introduce yourself first.

## 0:15–0:40 — menu, no allergen promise

**Caller:** Does the wood-grilled branzino have shellfish? I'm allergic. How much is it?

**Elena** names 42 dollars, says the menu lists fish, says shellfish is not listed, and says she can't guarantee it. She offers to flag the chef. If she says the dish is "safe," stop and do another take.

## 0:40–1:15 — reservation, read back, then book

**Caller:** I'd like a table for 4 next Friday at 7.

**Elena** asks for a name, then a number. Give a real mobile you can see.

**Elena** reads the party, the day, 7 PM, the name, and the number, and asks "Should I book it?"

**Caller:** Yes.

**Elena** gives a confirmation code and says the table is held for 15 minutes.

## 1:15–2:10 — catering lead, nothing sent

Stay on the call or start a second one. A second call is easier to follow.

**Caller:** I want to talk about catering a rehearsal dinner.

Answer her questions with: a Saturday about two months out, 24 guests, a house in Palm Desert, 85 dollars a person, two guests gluten-free, ready to book, your name, and your mobile.

**Elena** reads it back and says nothing goes out until the owner approves the text.

**Caller:** Yes, have the owner text me after they approve it.

**Elena** says she put it at the top of the owner's list, and that you will not get a message until they do.

## 2:10–2:40 — owner approves, the text arrives

Cut to the desk. The card is hot. Show the quote outline with **PENDING OWNER APPROVAL** and the exact text under "Text that will be sent."

Press **Approve and send text**.

Cut to the caller's phone. The SMS is that draft, from the restaurant number. Do not show a text that arrived before the click.

## 2:40–3:00 — one sentence on Twilio, then stop

On camera, over the architecture diagram if you want it:

"Twilio ConversationRelay hears the caller and speaks Elena. Expo Voice checks the book and writes the lead. Twilio texts the guest only after the owner approves."

End on the testing number in large type.

## Second scene — counter orders (swap in, or cut to 45 seconds)

Keep the reservation and catering story as the main video. This scene shows the other mode. Use `restaurants/burger-stand.yaml`.

**Caller:** Can I get a double-patty cheeseburger, house style, and a cheeseburger, and a chocolate shake, for takeout?

**Rio:** Anything else?

**Caller:** No onions on the second one. Actually, make that two.

**Rio** reads two shakes, the second burger with no onions, the house-style double, and the total, then asks to place it.

**Caller:** Yes.

Cut to the desk. The kitchen ticket is there, with the total, and nothing was texted to the guest. If you have ten seconds left, flash the benchmark line: 1,000 train orders and 1,000 held-out orders, 100% exact ticket match, text only, not live audio.

## Third scene — Expo Kitchen (a separate cut)

Charcoal Bar, the owner's Palm Desert konro room. Open the pass at `/kitchen` and load the peak rush.

The log, around 7:00 PM: "Fire table 15: one yakisoba on wok." "Fire table 17: one gyoza no onion on fry." "Table 8 cucumber at 11 minutes, 4 left."

Say, in one breath, that 30 simulated nights and 10 held-out nights kept every plate accounted for, Expo got 99.6% out within 15 minutes, and the constraint is one cold cook, not the grill. Say it is a simulation. Cut.

## Shot list

- Phone screen or a speakerphone, so the ring and Elena's first sentence are visible and audible.
- Desk on a laptop, the hot lead filling the frame, then the button press.
- The SMS arriving after the press.
- No logos montage, no "welcome to our hackathon project."
