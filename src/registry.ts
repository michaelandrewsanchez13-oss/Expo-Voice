import type { CallSession } from "./agent/session.js";

export class SessionRegistry {
  private readonly sessions = new Map<string, CallSession>();

  get(callSid: string): CallSession | undefined {
    return this.sessions.get(callSid);
  }

  set(callSid: string, session: CallSession): void {
    this.sessions.set(callSid, session);
  }
}
