import type { EarRole } from "./roles.js";

export type PacePriority = "urgent" | "routine";

type Queued = { text: string; priority: PacePriority };

export class Pacer {
  private readonly queues = new Map<EarRole, Queued[]>();
  private readonly hearing = new Set<EarRole>();
  private readonly quietUntil = new Map<EarRole, number>();

  push(role: EarRole, text: string, priority: PacePriority): void {
    const queue = this.queues.get(role) ?? [];
    queue.push({ text, priority });
    queue.sort((a, b) => (a.priority === b.priority ? 0 : a.priority === "urgent" ? -1 : 1));
    this.queues.set(role, queue);
  }

  setHearing(role: EarRole, hearing: boolean): void {
    if (hearing) this.hearing.add(role);
    else this.hearing.delete(role);
  }

  /** One utterance. Urgent lines jump the queue. Routine lines in front are spoken as one breath. */
  take(role: EarRole, now: number, gapSeconds: number): string | null {
    if (this.hearing.has(role)) return null;
    if ((this.quietUntil.get(role) ?? 0) > now) return null;
    const queue = this.queues.get(role) ?? [];
    if (!queue.length) return null;
    const priority = queue[0]?.priority ?? "routine";
    const parts: string[] = [];
    while (queue.length && queue[0]?.priority === priority && parts.join(" ").length < 240) {
      parts.push(queue.shift()?.text ?? "");
    }
    const text = parts.filter(Boolean).join(" ");
    const gap = gapSeconds > 0 ? Math.min(gapSeconds, 1 + text.length / 40) : 0;
    this.quietUntil.set(role, now + gap);
    return text;
  }

  waiting(role: EarRole): number {
    return this.queues.get(role)?.length ?? 0;
  }
}
