export type Outbound = {
  type: "text";
  token: string;
  last: boolean;
  interruptible: true;
  preemptible: true;
};

export class TwilioSpeaker {
  cancelled = false;
  private hold = "";
  private started = false;

  constructor(private readonly send: (payload: Outbound) => void) {}

  push(delta: string): void {
    if (this.cancelled || !delta) return;
    this.hold += delta;
    if (this.hold.length > 24) {
      const cut = this.hold.length - 12;
      this.emit(this.hold.slice(0, cut), false);
      this.hold = this.hold.slice(cut);
    }
  }

  finish(fullText: string, streamed: boolean): void {
    if (this.cancelled) return;
    if (!streamed) {
      this.hold = "";
      const parts = splitSpeakable(fullText);
      parts.forEach((part, index) => this.emit(part, index === parts.length - 1));
      return;
    }
    if (this.hold) this.emit(this.hold, true);
    else if (!this.started && fullText) this.emit(fullText, true);
  }

  cancel(): void {
    this.cancelled = true;
  }

  private emit(token: string, last: boolean): void {
    if (!token) return;
    this.started = true;
    this.send({ type: "text", token, last, interruptible: true, preemptible: true });
  }
}

export function splitSpeakable(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const parts = trimmed.split(/(?<=[.!?])\s+/).filter(Boolean);
  return parts.length ? parts : [trimmed];
}

export function playbackWaitMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(9000, 700 + words * 220);
}
