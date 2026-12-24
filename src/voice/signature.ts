import crypto from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Request } from "express";
import type { Env } from "../env.js";

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function first(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return v?.split(",")[0]?.trim() || undefined;
}

export function requestBase(req: Request, env: Env): string {
  if (env.publicBaseUrl) return trimTrailingSlash(env.publicBaseUrl);
  const proto = first(req.get("x-forwarded-proto")) ?? req.protocol;
  const host = first(req.get("x-forwarded-host")) ?? req.get("host");
  return trimTrailingSlash(`${proto}://${host}`);
}

/**
 * Twilio request signature: HMAC-SHA1 (base64) of the full URL followed by each POST
 * parameter, sorted by key, as key + value. See https://www.twilio.com/docs/usage/security
 */
export function computeTwilioSignature(authToken: string, url: string, params: Record<string, unknown> = {}): string {
  let data = url;
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (Array.isArray(value)) {
      for (const item of [...new Set(value.map(String))].sort()) data += key + item;
    } else if (value !== undefined && value !== null) {
      data += key + String(value);
    }
  }
  return crypto.createHmac("sha1", authToken).update(Buffer.from(data, "utf8")).digest("base64");
}

export function signaturesMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Verification is enforced when TWILIO_AUTH_TOKEN is set, unless explicitly bypassed with
 * ALLOW_UNSIGNED_TWILIO=true or SKIP_TWILIO_SIGNATURE=true (local dev / QA).
 */
export function signatureBypassed(env: Env): boolean {
  return !env.twilioAuthToken || env.allowUnsignedTwilio || env.skipTwilioSignature;
}

function warn(kind: string, path: string, reason: string): void {
  console.warn(`TWILIO_SIGNATURE_REJECTED ${JSON.stringify({ kind, path, reason })}`);
}

export function validWebhook(req: Request, env: Env, url: string): boolean {
  if (signatureBypassed(env)) return true;
  const signature = req.get("x-twilio-signature") ?? "";
  const path = req.originalUrl ?? url;
  if (!signature) {
    warn("webhook", path, "missing");
    return false;
  }
  try {
    const params = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
    // Twilio signs the exact URL it requested, including any query string.
    const query = path.includes("?") ? path.slice(path.indexOf("?")) : "";
    const signedUrl = url.includes("?") || !query ? url : `${url}${query}`;
    const ok = signaturesMatch(computeTwilioSignature(env.twilioAuthToken!, signedUrl, params), signature);
    if (!ok) warn("webhook", path, "mismatch");
    return ok;
  } catch {
    warn("webhook", path, "error");
    return false;
  }
}

/**
 * ConversationRelay sends X-Twilio-Signature on the WebSocket handshake and signs it like a webhook.
 * Twilio docs don't state whether the signed URL uses wss:// or https://, so accept either form.
 */
export function validSocket(req: IncomingMessage, env: Env): boolean {
  if (signatureBypassed(env)) return true;
  const header = req.headers["x-twilio-signature"];
  const signature = Array.isArray(header) ? header[0] : header;
  const path = req.url ?? "";
  if (!signature) {
    warn("websocket", path, "missing");
    return false;
  }
  try {
    const host = first(req.headers["x-forwarded-host"]) ?? req.headers.host ?? "localhost";
    const httpsBase = env.publicBaseUrl ? trimTrailingSlash(env.publicBaseUrl.replace(/^ws/, "http")) : `https://${host}`;
    const wssBase = httpsBase.replace(/^http/, "ws");
    const ok = [`${wssBase}${path}`, `${httpsBase}${path}`].some((url) =>
      signaturesMatch(computeTwilioSignature(env.twilioAuthToken!, url, {}), signature),
    );
    if (!ok) warn("websocket", path, "mismatch");
    return ok;
  } catch {
    warn("websocket", path, "error");
    return false;
  }
}
