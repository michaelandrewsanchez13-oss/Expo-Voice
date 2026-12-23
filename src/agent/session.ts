import { randomBytes } from "node:crypto";
import type { Restaurant } from "../restaurant.js";
import type { Store } from "../store.js";
import { buildSummary } from "../summary.js";
import type { CallLog, Handoff, Outcome } from "../types.js";
import { LocalDialogue, type DialogueHost } from "./localDialogue.js";
import type { ModelState, ToolModel, ToolTrace } from "./llm.js";
import type { KitchenNotifier } from "../ordering/kitchen.js";
import type { CanonicalOrder } from "../pos/order.js";
import { nextCallLanguage, type CallLanguage } from "../voice/language.js";
import { executeTool, type ToolContext } from "./tools.js";

const RANK: Record<Outcome, number> = {
  in_progress: 0,
  info: 1,
  hangup: 1,
  message: 2,
  transfer: 3,
  reservation: 4,
  order: 4,
  catering_lead: 5,
};

export type SayResult = {
  text: string;
  handoff: Handoff | null;
  streamed: boolean;
  aborted: boolean;
};

type Engine = {
  handle(text: string, onDelta?: (chunk: string) => void): Promise<{ text: string; streamed: boolean }>;
};

export type SessionOptions = {
  restaurant: Restaurant;
  store: Store;
  model?: ToolModel | null;
  now?: Date;
  callSid?: string;
  from?: string;
  to?: string;
  transferNumber?: string | null;
  source?: "phone" | "simulator";
  kitchen?: KitchenNotifier | null;
  expo?: { accept(order: CanonicalOrder): void } | null;
};

export class CallSession implements DialogueHost {
  readonly restaurant: Restaurant;
  readonly now: Date;
  readonly callSid: string;
  pendingHandoff: Handoff | null = null;
  callLanguage: CallLanguage = "en";
  readonly toolTrace: ToolTrace[] = [];
  readonly call: CallLog;
  private readonly store: Store;
  private readonly transferNumber: string | null;
  private readonly kitchen: KitchenNotifier | null;
  private readonly expo: { accept(order: CanonicalOrder): void } | null;
  private readonly model: ToolModel | null;
  private readonly modelState: ModelState = { messages: [] };
  private readonly engine: Engine;
  private epoch = 0;
  private inSay = false;
  private bargeText: string | null = null;
  /** Incremented whenever a model turn fails and the built-in host answers instead. */
  fallbackCount = 0;

  constructor(options: SessionOptions) {
    this.restaurant = options.restaurant;
    this.store = options.store;
    this.now = options.now ?? new Date();
    this.transferNumber = options.transferNumber ?? null;
    this.kitchen = options.kitchen ?? null;
    this.expo = options.expo ?? null;
    this.model = options.model ?? null;
    this.callSid = options.callSid ?? `sim_${randomBytes(3).toString("hex")}`;
    const startedAt = this.now.toISOString();
    this.call = {
      id: this.callSid,
      callSid: this.callSid,
      restaurantId: this.restaurant.id,
      from: options.from ?? "simulator",
      to: options.to ?? this.restaurant.name,
      startedAt,
      endedAt: null,
      transcript: [{ role: "assistant", text: this.restaurant.greeting, at: startedAt }],
      summary: "Call connected.",
      outcome: "in_progress",
      reservationId: null,
      leadId: null,
      messageId: null,
      orderId: null,
      allergyNotes: [],
      source: options.source ?? "simulator",
    };
    if (this.model) {
      this.model.seedGreeting(this.modelState, this.restaurant.greeting);
      this.engine = new LlmEngine(this.model, this, this.modelState);
    } else {
      this.engine = new LocalDialogue(this);
    }
    this.persist();
  }

  get allergyNotes(): string[] {
    return this.call.allergyNotes;
  }

  setHandoff(handoff: Handoff | null): void {
    this.pendingHandoff = handoff;
  }

  noteLanguage(text: string, detected?: string): CallLanguage | null {
    const next = nextCallLanguage(text, this.callLanguage, detected);
    if (next === this.callLanguage) return null;
    this.callLanguage = next;
    return next;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await executeTool(name, args, this.toolContext());
    this.toolTrace.push({ name, args, result });
    return result;
  }

  async say(userText: string, onDelta?: (chunk: string) => void): Promise<SayResult> {
    const token = this.epoch;
    this.pendingHandoff = null;
    this.push("user", userText);
    this.inSay = true;
    try {
      const result = await this.engine.handle(userText, (chunk) => {
        if (this.epoch === token) onDelta?.(chunk);
      });
      const aborted = this.epoch !== token;
      const text = aborted ? this.bargeText || result.text : result.text;
      this.push("assistant", text);
      if (aborted && this.bargeText) this.model?.noteInterrupt(this.modelState, this.bargeText);
      this.finishOutcome();
      this.persist();
      return { text, handoff: aborted ? null : this.pendingHandoff, streamed: result.streamed, aborted };
    } catch (error) {
      this.fallbackCount += 1;
      console.error("Expo Voice turn failed, falling back to local host", error instanceof Error ? error.message : error);
      if (this.model) {
        try {
          const fallbackEngine = new LocalDialogue(this);
          const fallbackResult = await fallbackEngine.handle(userText);
          this.push("assistant", fallbackResult.text);
          this.finishOutcome();
          this.persist();
          return { text: fallbackResult.text, handoff: this.pendingHandoff, streamed: false, aborted: false };
        } catch (fallbackError) {
          console.error("Expo Voice local fallback failed", fallbackError instanceof Error ? fallbackError.message : fallbackError);
        }
      }
      const text = "Something went wrong on my side. I can transfer you to the host, or take a message.";
      this.push("assistant", text);
      this.finishOutcome();
      this.persist();
      return { text, handoff: null, streamed: false, aborted: false };
    } finally {
      this.inSay = false;
    }
  }

  interrupt(heard: string): void {
    this.epoch += 1;
    this.bargeText = heard;
    if (this.inSay) return;
    for (let index = this.call.transcript.length - 1; index >= 0; index -= 1) {
      const turn = this.call.transcript[index];
      if (turn.role === "assistant") {
        turn.text = heard || turn.text;
        break;
      }
    }
    this.model?.noteInterrupt(this.modelState, heard);
    this.persist();
  }

  finish(): void {
    if (!this.call.endedAt) this.call.endedAt = new Date().toISOString();
    this.persist();
  }

  private finishOutcome(): void {
    if (this.pendingHandoff?.reasonCode === "goodbye" && RANK[this.call.outcome] <= RANK.info) {
      this.call.outcome = "hangup";
    } else if (this.call.outcome === "in_progress") {
      this.call.outcome = "info";
    }
    if (this.pendingHandoff) this.call.endedAt = new Date().toISOString();
  }

  private push(role: "user" | "assistant", text: string): void {
    this.call.transcript.push({ role, text, at: new Date().toISOString() });
  }

  private persist(): void {
    this.call.summary = buildSummary(this.call, this.store, this.restaurant, this.now);
    this.store.upsertCall(this.call);
  }

  private toolContext(): ToolContext {
    return {
      restaurant: this.restaurant,
      store: this.store,
      now: this.now,
      callSid: this.callSid,
      transferNumber: this.transferNumber,
      allergyNotes: this.call.allergyNotes,
      addAllergyNote: (note: string) => {
        this.call.allergyNotes.push(note);
      },
      setReservationId: (id: string) => {
        this.call.reservationId = id;
      },
      setLeadId: (id: string) => {
        this.call.leadId = id;
      },
      setMessageId: (id: string) => {
        this.call.messageId = id;
      },
      setOrderId: (id: string) => {
        this.call.orderId = id;
      },
      setOutcome: (outcome: Outcome) => {
        if (RANK[outcome] >= RANK[this.call.outcome]) this.call.outcome = outcome;
      },
      setHandoff: (handoff: Handoff | null) => {
        this.pendingHandoff = handoff;
      },
      kitchen: this.kitchen,
      expo: this.expo,
    };
  }
}

class LlmEngine implements Engine {
  constructor(
    private readonly model: ToolModel,
    private readonly host: CallSession,
    private readonly state: ModelState,
  ) {}

  async handle(text: string, onDelta?: (chunk: string) => void): Promise<{ text: string; streamed: boolean }> {
    const result = await this.model.run({
      restaurant: this.host.restaurant,
      now: this.host.now,
      state: this.state,
      userText: text,
      execute: async (name, args) => this.host.callTool(name, asRecord(args)),
      onDelta,
    });
    return { text: result.text, streamed: result.streamed };
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}
