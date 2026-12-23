import type { IncomingMessage } from "node:http";
import type { Request } from "express";
import twilio from "twilio";
import type { Env } from "../env.js";

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export function requestBase(req: Request, env: Env): string {
  if (env.publicBaseUrl) return trimTrailingSlash(env.publicBaseUrl);
  const proto = req.get("x-forwarded-proto") ?? req.protocol;
  const host = req.get("x-forwarded-host") ?? req.get("host");
  return trimTrailingSlash(`${proto}://${host}`);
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
  const forwardedHost = req.headers["x-forwarded-host"];
  const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) ?? req.headers.host ?? "localhost";
  const httpsBase = env.publicBaseUrl ? trimTrailingSlash(env.publicBaseUrl.replace(/^ws/, "http")) : `https://${host}`;
  const wssBase = httpsBase.replace(/^http/, "ws");
  const path = req.url ?? "";
  return (
    twilio.validateRequest(env.twilioAuthToken, signature, `${wssBase}${path}`, {}) ||
    twilio.validateRequest(env.twilioAuthToken, signature, `${httpsBase}${path}`, {})
  );
}
