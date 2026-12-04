import type { IncomingMessage } from "node:http";
import type { Request } from "express";
import twilio from "twilio";
import type { Env } from "../env.js";

export function requestBase(req: Request, env: Env): string {
  if (env.publicBaseUrl) return env.publicBaseUrl;
  const proto = req.get("x-forwarded-proto") ?? req.protocol;
  const host = req.get("x-forwarded-host") ?? req.get("host");
  return `${proto}://${host}`;
}

export function validWebhook(req: Request, env: Env, url: string): boolean {
  if (env.skipTwilioSignature) return true;
  if (!env.twilioAuthToken) return false;
  const signature = req.get("x-twilio-signature") ?? "";
  const params = req.body && typeof req.body === "object" ? (req.body as Record<string, string>) : {};
  return twilio.validateRequest(env.twilioAuthToken, signature, url, params);
}

export function validSocket(req: IncomingMessage, env: Env): boolean {
  if (env.skipTwilioSignature) return true;
  if (!env.twilioAuthToken) return false;
  const header = req.headers["x-twilio-signature"];
  const signature = Array.isArray(header) ? header[0] : header;
  if (!signature) return false;
  const host = req.headers.host ?? "localhost";
  const base = env.publicBaseUrl ? env.publicBaseUrl.replace(/^http/, "ws") : `wss://${host}`;
  return twilio.validateRequest(env.twilioAuthToken, signature, `${base}${req.url ?? ""}`, {});
}
