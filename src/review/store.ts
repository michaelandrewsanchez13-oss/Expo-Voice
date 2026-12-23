/**
 * Rolling in-memory recorder of recent phone calls for review.
 * Stores only a short call tag (first 8 chars of the call id), never caller phone numbers.
 */

export type ReviewTurn = {
  turn: number;
  heard: string;
  replied: string;
  ms: number;
  tools: string[];
  provider?: string;
  streamed?: boolean;
  queued?: boolean;
  ignoredFiller?: boolean;
  interrupted?: boolean;
  fallback?: boolean;
};

export type ReviewCall = {
  callTag: string;
  startedAt: string;
  endedAt: string | null;
  turns: ReviewTurn[];
  avgMs: number;
  maxMs: number;
  fallbackTurns: number;
};

export const REVIEW_CALL_LIMIT = 50;

export class CallRecorder {
  private calls: ReviewCall[] = [];
  private active = new Map<string, ReviewCall>();

  constructor(private readonly limit = REVIEW_CALL_LIMIT, private readonly now: () => Date = () => new Date()) {}

  start(callTag: string): void {
    const call: ReviewCall = {
      callTag,
      startedAt: this.now().toISOString(),
      endedAt: null,
      turns: [],
      avgMs: 0,
      maxMs: 0,
      fallbackTurns: 0,
    };
    this.active.set(callTag, call);
    this.calls.push(call);
    if (this.calls.length > this.limit) {
      const removed = this.calls.shift();
      if (removed && this.active.get(removed.callTag) === removed) this.active.delete(removed.callTag);
    }
  }

  turn(callTag: string, turn: ReviewTurn): void {
    let call = this.active.get(callTag);
    if (!call) {
      this.start(callTag);
      call = this.active.get(callTag)!;
    }
    call.turns.push(turn);
    summarize(call);
  }

  end(callTag: string): ReviewCall | null {
    const call = this.active.get(callTag);
    if (!call) return null;
    call.endedAt = this.now().toISOString();
    summarize(call);
    this.active.delete(callTag);
    return call;
  }

  /** Newest first. */
  recent(): ReviewCall[] {
    return this.calls.slice().reverse().map((call) => ({ ...call, turns: call.turns.map((t) => ({ ...t })) }));
  }
}

export function summarize(call: ReviewCall): void {
  // Turns that produced a reply (queued/ignored filler notices carry no timing).
  const timed = call.turns.filter((t) => !(t.ignoredFiller || (t.queued && !t.replied)));
  call.avgMs = timed.length ? Math.round(timed.reduce((sum, t) => sum + t.ms, 0) / timed.length) : 0;
  call.maxMs = timed.reduce((max, t) => Math.max(max, t.ms), 0);
  call.fallbackTurns = call.turns.filter((t) => t.fallback).length;
}

/** Shared recorder used by the relay and the review endpoint. */
export const callRecorder = new CallRecorder();
