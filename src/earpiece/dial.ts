import twilio from "twilio";
import type { Env } from "../env.js";
import type { EarRole } from "./roles.js";

export async function dialEarpiece(env: Env, to: string, station: EarRole, voiceUrl: string): Promise<string> {
  if (!env.twilioAccountSid || !env.twilioAuthToken || !env.twilioPhoneNumber) {
    throw new Error("Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBER, then call again.");
  }
  const client = twilio(env.twilioAccountSid, env.twilioAuthToken);
  const call = await client.calls.create({ to, from: env.twilioPhoneNumber, url: `${voiceUrl}?station=${station}` });
  return call.sid;
}
