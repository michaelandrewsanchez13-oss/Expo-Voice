import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { Env } from "../env.js";
import { resolvedProvider } from "../env.js";
import { buildSystemPrompt } from "./prompt.js";
import { toolSpecs, type ToolSpec } from "./tools.js";
import type { Restaurant } from "../restaurant.js";

export type ToolTrace = { name: string; args: unknown; result: unknown };

export type ModelState = { messages: unknown[] };

export type ToolModel = {
  provider: "openai" | "anthropic" | "gemini";
  seedGreeting(state: ModelState, greeting: string): void;
  noteInterrupt(state: ModelState, heard: string): void;
  run(args: {
    restaurant: Restaurant;
    now: Date;
    state: ModelState;
    userText: string;
    execute: (name: string, args: unknown) => Promise<unknown>;
    onDelta?: (chunk: string) => void;
  }): Promise<{ text: string; streamed: boolean; toolTrace: ToolTrace[] }>;
};

type LooseClient = {
  chat: { completions: { create: (body: Record<string, unknown>) => Promise<unknown> } };
};

type LooseAnthropic = {
  messages: { create: (body: Record<string, unknown>) => Promise<unknown> };
};

export const GEMINI_OPENAI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";

export function createToolModel(env: Env, clients?: { openai?: LooseClient; anthropic?: LooseAnthropic }): ToolModel | null {
  const choice = resolvedProvider(env);
  if (choice === "local") return null;
  if (choice === "openai") {
    const client = clients?.openai ?? (new OpenAI({ apiKey: env.openAiKey ?? "", timeout: 12_000, maxRetries: 1 }) as unknown as LooseClient);
    return new OpenAiModel(client, env.openAiModel);
  }
  if (choice === "gemini") {
    const client =
      clients?.openai ??
      (new OpenAI({ apiKey: env.geminiKey ?? "", baseURL: GEMINI_OPENAI_BASE_URL, timeout: 8_000, maxRetries: 0 }) as unknown as LooseClient);
    return new OpenAiModel(withFastRateLimitRetry(client), env.geminiModel, "gemini");
  }
  const client = clients?.anthropic ?? (new Anthropic({ apiKey: env.anthropicKey ?? "" }) as unknown as LooseAnthropic);
  return new AnthropicModel(client, env.anthropicModel);
}

/** Gemini free tier 429s: retry once after a short pause instead of the SDK's long backoff. */
export function withFastRateLimitRetry(client: LooseClient, pauseMs = 400): LooseClient {
  return {
    chat: {
      completions: {
        create: async (body) => {
          try {
            return await client.chat.completions.create(body);
          } catch (error) {
            const status = (error as { status?: number }).status;
            if (status !== 429) throw error;
            console.error("Gemini rate limited (429), retrying once", { pauseMs });
            await new Promise((resolve) => setTimeout(resolve, pauseMs));
            return client.chat.completions.create(body);
          }
        },
      },
    },
  };
}

export class OpenAiModel implements ToolModel {
  provider: "openai" | "gemini";

  constructor(
    private readonly client: LooseClient,
    private readonly model: string,
    provider: "openai" | "gemini" = "openai",
  ) {
    this.provider = provider;
  }

  seedGreeting(state: ModelState, greeting: string): void {
    state.messages.push(
      { role: "user", content: "(The call connected.)" },
      { role: "assistant", content: greeting },
    );
  }

  noteInterrupt(state: ModelState, heard: string): void {
    const messages = state.messages as Array<{ role?: string; content?: unknown; tool_calls?: unknown }>;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role === "assistant" && typeof message.content === "string" && !message.tool_calls) {
        message.content = heard;
        return;
      }
    }
  }

  async run(args: {
    restaurant: Restaurant;
    now: Date;
    state: ModelState;
    userText: string;
    execute: (name: string, args: unknown) => Promise<unknown>;
    onDelta?: (chunk: string) => void;
  }): Promise<{ text: string; streamed: boolean; toolTrace: ToolTrace[] }> {
    const messages = args.state.messages as Array<Record<string, unknown>>;
    const turnStart = messages.length;
    messages.push({ role: "user", content: args.userText });
    try {
      return await this.runTurn(args, messages);
    } catch (error) {
      // Drop this turn's partial history (e.g. an assistant tool_calls message whose
      // follow-up request failed) so later turns are not poisoned.
      messages.length = turnStart;
      throw error;
    }
  }

  private async runTurn(
    args: {
      restaurant: Restaurant;
      now: Date;
      state: ModelState;
      userText: string;
      execute: (name: string, args: unknown) => Promise<unknown>;
      onDelta?: (chunk: string) => void;
    },
    messages: Array<Record<string, unknown>>,
  ): Promise<{ text: string; streamed: boolean; toolTrace: ToolTrace[] }> {
    const system = buildSystemPrompt(args.restaurant, args.now);
    const trace: ToolTrace[] = [];
    let streamed = false;
    for (let round = 0; round < 4; round += 1) {
      const turn = await this.complete(system, messages, args.onDelta);
      if (turn.toolCalls.length) {
        messages.push({
          role: "assistant",
          content: turn.content || null,
          tool_calls: turn.toolCalls,
        });
        for (const call of turn.toolCalls) {
          const parsedArgs = parseArgs(call.function.arguments);
          const result = await args.execute(call.function.name, parsedArgs);
          trace.push({ name: call.function.name, args: parsedArgs, result });
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(result),
          });
        }
        continue;
      }
      const text = turn.content.trim() || fallback();
      messages.push({ role: "assistant", content: text });
      streamed = turn.streamed;
      return { text, streamed, toolTrace: trace };
    }
    const text = fallback();
    messages.push({ role: "assistant", content: text });
    return { text, streamed, toolTrace: trace };
  }

  private async complete(
    system: string,
    messages: Array<Record<string, unknown>>,
    onDelta?: (chunk: string) => void,
  ): Promise<{ content: string; streamed: boolean; toolCalls: ToolCall[] }> {
    const body: Record<string, unknown> = {
      model: this.model,
      temperature: 0.3,
      max_tokens: 220,
      messages: [{ role: "system", content: system }, ...messages],
      tools: openAiTools(toolSpecs),
    };
    if (!onDelta) {
      const response = (await this.client.chat.completions.create(body)) as {
        choices?: Array<{ message?: { content?: string | null; tool_calls?: ToolCall[] } }>;
      };
      const message = response.choices?.[0]?.message as (Record<string, unknown> & { content?: string | null; tool_calls?: ToolCall[] }) | undefined;
      return { content: message?.content ?? "", toolCalls: (message?.tool_calls ?? []).map(keepToolCall), streamed: false };
    }
    const stream = (await this.client.chat.completions.create({ ...body, stream: true })) as AsyncIterable<{
      choices?: Array<{ delta?: { content?: string; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string }; extra_content?: unknown }> } }>;
    }>;
    let content = "";
    const calls = new Map<number, ToolCall>();
    let emitted = false;
    for await (const chunk of stream) {
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.tool_calls) {
        for (const call of delta.tool_calls) {
          // Gemini can send parallel tool calls that share the same index; a new id means a new call.
          let key = call.index;
          const existing = calls.get(key);
          if (existing && call.id && existing.id && existing.id !== call.id) {
            key = Math.max(...calls.keys()) + 1;
          }
          const slot = calls.get(key) ?? { id: "", type: "function" as const, function: { name: "", arguments: "" } };
          if (call.extra_content !== undefined) slot.extra_content = mergeExtra(slot.extra_content, call.extra_content);
          if (call.id && !slot.id) slot.id = call.id;
          if (call.function?.name) slot.function.name += call.function.name;
          if (call.function?.arguments) slot.function.arguments += call.function.arguments;
          calls.set(key, slot);
        }
      }
      if (delta.content) {
        content += delta.content;
        if (calls.size === 0) {
          emitted = true;
          onDelta(delta.content);
        }
      }
    }
    const toolCalls = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => call);
    return { content, toolCalls, streamed: emitted && toolCalls.length === 0 };
  }
}

export class AnthropicModel implements ToolModel {
  provider = "anthropic" as const;

  constructor(
    private readonly client: LooseAnthropic,
    private readonly model: string,
  ) {}

  seedGreeting(state: ModelState, greeting: string): void {
    state.messages.push(
      { role: "user", content: "(The call connected.)" },
      { role: "assistant", content: greeting },
    );
  }

  noteInterrupt(state: ModelState, heard: string): void {
    const messages = state.messages as Array<{ role?: string; content?: unknown }>;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role !== "assistant") continue;
      if (typeof message.content === "string") {
        message.content = heard;
        return;
      }
      if (Array.isArray(message.content) && !message.content.some((block) => (block as { type?: string }).type === "tool_use")) {
        message.content = heard;
        return;
      }
    }
  }

  async run(args: {
    restaurant: Restaurant;
    now: Date;
    state: ModelState;
    userText: string;
    execute: (name: string, args: unknown) => Promise<unknown>;
    onDelta?: (chunk: string) => void;
  }): Promise<{ text: string; streamed: boolean; toolTrace: ToolTrace[] }> {
    const messages = args.state.messages as Array<Record<string, unknown>>;
    messages.push({ role: "user", content: args.userText });
    const system = buildSystemPrompt(args.restaurant, args.now);
    const trace: ToolTrace[] = [];
    for (let round = 0; round < 4; round += 1) {
      const response = (await this.client.messages.create({
        model: this.model,
        max_tokens: 400,
        system,
        tools: toolSpecs.map((tool) => ({
          name: tool.name,
          description: tool.description,
          input_schema: tool.parameters,
        })),
        messages,
      })) as { content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: unknown }> };
      const blocks = response.content ?? [];
      const toolUses = blocks.filter((block) => block.type === "tool_use");
      const text = blocks
        .filter((block) => block.type === "text")
        .map((block) => block.text ?? "")
        .join("")
        .trim();
      if (toolUses.length) {
        messages.push({ role: "assistant", content: blocks });
        const results = [];
        for (const block of toolUses) {
          const result = await args.execute(block.name ?? "", block.input ?? {});
          trace.push({ name: block.name ?? "", args: block.input ?? {}, result });
          results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(result) });
        }
        messages.push({ role: "user", content: results });
        continue;
      }
      const finalText = text || fallback();
      messages.push({ role: "assistant", content: finalText });
      if (args.onDelta) args.onDelta(finalText);
      return { text: finalText, streamed: Boolean(args.onDelta), toolTrace: trace };
    }
    const text = fallback();
    messages.push({ role: "assistant", content: text });
    return { text, streamed: false, toolTrace: trace };
  }
}

// extra_content carries Gemini's thought_signature, which must be echoed back on the next request.
type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string }; extra_content?: unknown };

function keepToolCall(call: ToolCall): ToolCall {
  const kept: ToolCall = { id: call.id, type: "function", function: { name: call.function?.name ?? "", arguments: call.function?.arguments ?? "" } };
  if (call.extra_content !== undefined) kept.extra_content = call.extra_content;
  return kept;
}

function mergeExtra(previous: unknown, next: unknown): unknown {
  if (previous && next && typeof previous === "object" && typeof next === "object" && !Array.isArray(previous) && !Array.isArray(next)) {
    const out: Record<string, unknown> = { ...(previous as Record<string, unknown>) };
    for (const [key, value] of Object.entries(next as Record<string, unknown>)) {
      out[key] = key in out ? mergeExtra(out[key], value) : value;
    }
    return out;
  }
  return next;
}

function openAiTools(specs: ToolSpec[]): unknown[] {
  return specs.map((tool) => ({
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));
}

function parseArgs(raw: string): unknown {
  try {
    return JSON.parse(raw || "{}") as unknown;
  } catch {
    return {};
  }
}

function fallback(): string {
  return "I can help with hours, the menu, a table, or a private event. What do you need?";
}
