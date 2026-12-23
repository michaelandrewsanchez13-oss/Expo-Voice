import { describe, expect, it } from "vitest";
import { OpenAiModel } from "../src/agent/llm.js";
import { NOW, restaurant } from "./helpers.js";

type Msg = { role: string; tool_calls?: Array<{ extra_content?: unknown }> };

describe("Gemini thought signatures", () => {
  it("echoes extra_content on streamed tool calls and rolls history back when a turn fails", async () => {
    const requests: Msg[][] = [];
    let mode: "ok" | "fail" = "ok";
    let step = 0;
    const sig = (n: number) => ({ google: { thought_signature: `sig-${n}` } });
    const client = {
      chat: {
        completions: {
          create: async (body: { messages: Msg[] }) => {
            requests.push(JSON.parse(JSON.stringify(body.messages)));
            step += 1;
            if (mode === "fail") throw new Error("400 thought_signature");
            const tool = step === 1 ? ["search_menu", '{"query":"karaage"}'] : step === 2 ? ["flag_for_chef", '{"note":"sesame"}'] : null;
            if (tool) {
              return (async function* () {
                yield { choices: [{ delta: { tool_calls: [{ index: 0, id: `call_${step}`, function: { name: tool[0], arguments: tool[1] }, extra_content: sig(step) }] } }] };
              })();
            }
            return (async function* () {
              yield { choices: [{ delta: { content: "Noted, the chef will verify." } }] };
            })();
          },
        },
      },
    };
    const model = new OpenAiModel(client as never, "gemini-flash-lite-latest", "gemini");
    const state = { messages: [] as unknown[] };
    model.seedGreeting(state, "Hello");
    const result = await model.run({
      restaurant: restaurant(),
      now: NOW,
      state,
      userText: "I want karaage, I have a sesame allergy",
      execute: async () => ({ ok: true }),
      onDelta: () => {},
    });
    expect(result.text).toBe("Noted, the chef will verify.");
    expect(result.toolTrace.map((t) => t.name)).toEqual(["search_menu", "flag_for_chef"]);
    const third = requests[2].flatMap((m) => m.tool_calls ?? []).map((c) => c.extra_content);
    expect(third).toEqual([sig(1), sig(2)]);

    const before = JSON.stringify(state.messages);
    mode = "fail";
    await expect(
      model.run({ restaurant: restaurant(), now: NOW, state, userText: "hello?", execute: async () => ({ ok: true }) }),
    ).rejects.toThrow();
    expect(JSON.stringify(state.messages)).toBe(before);
  });
});
