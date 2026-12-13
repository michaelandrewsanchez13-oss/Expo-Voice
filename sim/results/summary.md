# Expo Kitchen simulation

Charcoal Bar, Palm Desert. This is a model of a first-year dinner service, not a record of live service. Food prices are placeholders. Cook times and station capacities are opening assumptions: 14 konro sticks, 2 fryer baskets, 2 noodle burners, 1 cold cook, 1 pastry hand, 3 bar pours. Parties are 2–6 with bar seats, one 8-top on every third night, drinks first, then two waves of share plates, dessert only when the table asks. The same nights are run two ways. Expo staggers a wave so the plates land together and protects the 15-minute clock. First-in-first-out fires whatever has been waiting longest.

Ticket accuracy counts every ordered plate once. An 86 is a void, not a lost plate. A refire keeps the same plate id.

## Train

Seed 20261204 family, 30 nights, about 66 covers requested per night.

| | Expo | First-in-first-out |
| --- | ---: | ---: |
| Plates inside 15 minutes | 99.6% | 99.9% |
| Average ticket | 5m 36s | 4m 46s |
| 95th percentile | 10m 8s | 8m 54s |

Expo check: submitted 4973, served 4858, voids 115, lost 0, duplicate 0, misrouted 0, stuck 0.

FIFO check: submitted 4973, served 4861, voids 112, lost 0, duplicate 0, misrouted 0, stuck 0.

Worst Expo table: 9 at 20m 36s. Worst FIFO table: 9 at 17m.

| Station | Opening capacity | Busy | Mean wait to fire | Inside 15 min |
| --- | --- | ---: | ---: | ---: |
| Konro | 14 sticks | 7.7% | 0m 33s | 100.0% |
| Fry | 2 baskets | 13.1% | 1m 50s | 100.0% |
| Wok | 2 burners | 7.6% | 0m 30s | 100.0% |
| Cold | 1 cook | 19.0% | 5m 9s | 97.3% |
| Pastry | 1 hands | 5.4% | 1m 1s | 100.0% |
| Bar | 3 pours | 5.8% | 0m 16s | 100.0% |

## Held-out

10 nights from a separate seed.

| | Expo | First-in-first-out |
| --- | ---: | ---: |
| Plates inside 15 minutes | 98.7% | 99.4% |
| Average ticket | 5m 49s | 4m 52s |
| 95th percentile | 10m 45s | 9m 8s |

Expo check: lost 0, duplicate 0, misrouted 0, stuck 0. FIFO check: lost 0, duplicate 0, misrouted 0, stuck 0.

## Recommendation

Cold is the limit: mean wait before fire 5m 9s, 19% busy across the staffed window, 97% of its plates inside 15 minutes. For a 50–80 cover night, staff cold with about 2 cooks before you add dining seats. That queue is where the 15-minute promise gets spent. Next pressure is Fry. Fry at 2 baskets and wok at 2 burners are not the limit while their waits stay under 3 minutes. Pastry is quiet. The bar, at 3 pours, stays ahead of the food.

The held-out nights point at the same constraint (Cold). Do not read these minutes as a promise for a real Saturday. A live pass would replace the assumed cook times with tickets from the actual line.

## Peak callouts

One busy train night, 7:00–7:45 PM, Expo.

- 7:00 PM Table 8 cucumber at 11 minutes, 4 left.
- 7:00 PM Table 8 karaage at 11 minutes, 4 left.
- 7:00 PM Table 8 cucumber at 11 minutes, 4 left.
- 7:00 PM Fire table 15: one yakisoba on wok.
- 7:00 PM Fire table 17: one gyoza no onion on fry.
- 7:00 PM Fire table 8: one cucumber on cold.
- 7:02 PM Fire table 8: one pork belly on konro.
- 7:03 PM Fire table 8: one ramen on wok.
- 7:04 PM Fire table 2: one gyoza on fry.
- 7:04 PM Fire table 2: one edamame on cold.
- 7:05 PM Fire table 10: one soft serve on pastry.
- 7:06 PM Fire table 7: one date on konro.
- 7:06 PM Fire table 10: one mochi on pastry.
- 7:08 PM Fire table 6: one soft serve on pastry.
- 7:08 PM Table 2 gyoza at 11 minutes, 4 left.
- 7:09 PM Fire table 6: one soft serve on pastry.
- 7:10 PM Fire table 2: one eggplant on konro.
- 7:11 PM Fire table 6: one mochi on pastry.
