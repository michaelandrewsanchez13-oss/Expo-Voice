import { describe, expect, it } from "vitest";
import { AnthropicModel, OpenAiModel } from "../src/agent/llm.js";
import { buildSystemPrompt } from "../src/agent/prompt.js";
import { NOW, restaurant } from "./helpers.js";

describe("pluggable models", () => {
  it("tells the model never to guarantee allergen safety", () => {
    const prompt = buildSystemPrompt(restaurant(), NOW);
    expect(prompt).toMatch(/Never say a dish is safe/);
    expect(prompt).toMatch(/PENDING OWNER APPROVAL/);
    expect(prompt).toMatch(/callerConfirmed/);
  });

  it("runs an OpenAI tool call before speaking", async () => {
    const seen: string[] = [];
    let step = 0;
    const client = {
      chat: {
        completions: {
          create: async (body: { messages: Array<{ role: string; content?: string }> }) => {
            if (step === 0) {
              expect(body.messages[0]?.content).toMatch(/Never say a dish is safe/);
            }
            step += 1;
            if (step === 1) {
              return {
                choices: [
                  {
                    message: {
                      content: null,
                      tool_calls: [
                        {
                          id: "call_1",
                          type: "function",
                          function: {
                            name: "check_availability",
                            arguments: JSON.stringify({ date: "2026-12-11", time: "19:00", partySize: 4 }),
                          },
                        },
                      ],
                    },
                  },
                ],
              };
            }
            return { choices: [{ message: { content: "Friday at 7 PM is open for four.", tool_calls: [] } }] };
          },
        },
      },
    };
    const model = new OpenAiModel(client as never, "test-model");
    const state = { messages: [] as unknown[] };
    const result = await model.run({
      restaurant: restaurant(),
      now: NOW,
      state,
      userText: "Table for 4 next Friday at 7.",
      execute: async (name) => {
        seen.push(name);
        return { ok: true, available: true };
      },
    });
    expect(seen).toEqual(["check_availability"]);
    expect(result.text).toMatch(/open/i);
  });

  it("runs an Anthropic tool call before speaking", async () => {
    const seen: string[] = [];
    let step = 0;
    const client = {
      messages: {
        create: async () => {
          step += 1;
          if (step === 1) {
            return {
              content: [
                { type: "tool_use", id: "toolu_1", name: "get_restaurant_info", input: { topic: "hours", day: "friday" } },
              ],
            };
          }
          return { content: [{ type: "text", text: "Friday dinner runs from 5 PM to 10:30 PM." }] };
        },
      },
    };
    const model = new AnthropicModel(client, "test-model");
    const result = await model.run({
      restaurant: restaurant(),
      now: NOW,
      state: { messages: [] },
      userText: "What time are you open Friday?",
      execute: async (name) => {
        seen.push(name);
        return { ok: true, speech: "Friday we're open for dinner from 5 PM to 10:30 PM." };
      },
    });
    expect(seen).toEqual(["get_restaurant_info"]);
    expect(result.text).toMatch(/10:30/);
  });
});
