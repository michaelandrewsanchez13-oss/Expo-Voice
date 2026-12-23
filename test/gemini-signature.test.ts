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

describe("Gemini parallel tool calls", () => {
  it("keeps two streamed tool calls separate when they share the same index", async () => {
    const executed: string[] = [];
    let step = 0;
    const client = {
      chat: {
        completions: {
          create: async () => {
            step += 1;
            if (step === 1) {
              return (async function* () {
                yield { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_a", function: { name: "flag_for_chef", arguments: '{"note":"sesame"}' } }] } }] };
                yield { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_b", function: { name: "submit_order", arguments: '{"callerConfirmed":true}' } }] } }] };
              })();
            }
            return (async function* () {
              yield { choices: [{ delta: { content: "Done." } }] };
            })();
          },
        },
      },
    };
    const model = new OpenAiModel(client as never, "gemini-flash-lite-latest", "gemini");
    const state = { messages: [] as unknown[] };
    const result = await model.run({
      restaurant: restaurant(),
      now: NOW,
      state,
      userText: "yes",
      execute: async (name) => {
        executed.push(name);
        return { ok: true };
      },
      onDelta: () => {},
    });
    expect(executed).toEqual(["flag_for_chef", "submit_order"]);
    expect(result.text).toBe("Done.");
  });
});
