import twilio from "twilio";
import type { Env } from "./env.js";

export type SmsSender = {
  configured: boolean;
  send(to: string, body: string): Promise<{ sid: string }>;
};

export class SmsNotConfiguredError extends Error {
  constructor() {
    super("Twilio SMS is not configured");
    this.name = "SmsNotConfiguredError";
  }
}

export function createSmsSender(env: Env): SmsSender {
  if (!env.twilioAccountSid || !env.twilioAuthToken || !env.twilioPhoneNumber) {
    return {
      configured: false,
      async send(): Promise<{ sid: string }> {
        throw new SmsNotConfiguredError();
      },
    };
  }
  const client = twilio(env.twilioAccountSid, env.twilioAuthToken);
  const from = env.twilioPhoneNumber;
  return {
    configured: true,
    async send(to: string, body: string): Promise<{ sid: string }> {
      const message = await client.messages.create({ to, from, body });
      return { sid: message.sid };
    },
  };
}

export function recordingSender(): SmsSender & { sent: { to: string; body: string; sid: string }[] } {
  const sent: { to: string; body: string; sid: string }[] = [];
  return {
    configured: true,
    sent,
    async send(to: string, body: string) {
      const sid = `SM${sent.length + 1}`;
      sent.push({ to, body, sid });
      return { sid };
    },
  };
}
