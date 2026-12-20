# Order accuracy

Text-level accuracy on seeded synthetic orders. This is not a measure of real phone audio or open-ended speech. No OpenAI, Gemini, or Anthropic key was set, so the live model adapters were not scored.

The built-in host runs every order through a full call: the order, any mid-order change, "that's it", one fries upsell when there is no side, a read-back with the total, and a yes. The kitchen ticket is compared to the structured order: item, quantity, modifiers, size, and total.

| Set | Seed | Orders | Exact | Accuracy |
| --- | ---: | ---: | ---: | ---: |
| Train | 20261204 | 1000 | 1000 | 100.00% |
| Held-out | 20270125 | 1000 | 1000 | 100.00% |

## Train errors

None.

## Held-out errors

None.

## Train failures

None.

## Held-out failures

None.
