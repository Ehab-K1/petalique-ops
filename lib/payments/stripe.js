/*
 * The only file that talks to Stripe. It uses Stripe's REST API directly, so the
 * app needs no Stripe library, and tests can point STRIPE_API_BASE at a stand-in.
 *
 * Environment:
 *   STRIPE_SECRET_KEY      sk_test_… on Preview, sk_live_… on Production (restricted rk_ keys work too)
 *   STRIPE_WEBHOOK_SECRET  whsec_… from the webhook endpoint registered in Stripe
 *   STRIPE_API_BASE        tests only
 */
import crypto from "crypto";
import { safeEqual } from "../security/crypto.js";

const apiBase = () => String(process.env.STRIPE_API_BASE || "https://api.stripe.com").replace(/\/+$/, "");

export function stripeConfig() {
  const key = String(process.env.STRIPE_SECRET_KEY || "").trim();
  const webhookSecret = String(process.env.STRIPE_WEBHOOK_SECRET || "").trim();
  let mode = "off";
  if (/^(sk|rk)_live_/.test(key)) mode = "live";
  else if (/^(sk|rk)_test_/.test(key)) mode = "test";
  else if (key) mode = "unknown";
  return {
    mode,
    ready: mode === "live" || mode === "test",
    hasWebhookSecret: /^whsec_/.test(webhookSecret),
    key,
    webhookSecret,
  };
}

/* Stripe takes form encoding with brackets for nested values: a[b][0][c]=… */
export function formEncode(obj, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item && typeof item === "object") formEncode(item, `${key}[${i}]`, out);
        else out.append(`${key}[${i}]`, String(item));
      });
    } else if (typeof v === "object") {
      formEncode(v, key, out);
    } else {
      out.append(key, String(v));
    }
  }
  return out;
}

export class StripeError extends Error {
  constructor(message, status, detail) {
    super(message);
    this.status = status;
    this.detail = detail || null;
  }
}

async function call(method, path, params, { idempotencyKey } = {}) {
  const { key, ready } = stripeConfig();
  if (!ready) throw new StripeError("Card payments aren't connected yet.", 503);
  const headers = { Authorization: `Bearer ${key}` };
  let body;
  if (params && method !== "GET") {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = formEncode(params).toString();
  }
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  let res;
  try {
    res = await fetch(apiBase() + path, { method, headers, body, cache: "no-store", signal: AbortSignal.timeout(15000) });
  } catch (err) {
    throw new StripeError("Couldn't reach the card processor. Try again in a minute.", 502, { cause: String(err?.message || err) });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new StripeError(data?.error?.message || `Card processor error (${res.status}).`, res.status, data?.error || null);
  }
  return data;
}

export const createCheckoutSession = (params, opts) => call("POST", "/v1/checkout/sessions", params, opts);
export const retrieveCheckoutSession = (id) => call("GET", `/v1/checkout/sessions/${encodeURIComponent(id)}`);
export const expireCheckoutSession = (id) => call("POST", `/v1/checkout/sessions/${encodeURIComponent(id)}/expire`, {});

/*
 * Stripe signs each notification: header "t=<unix>,v1=<hex>[,v1=…]", where
 * v1 = HMAC-SHA256(secret, "<t>.<raw body>"). Anything older than five minutes is
 * refused so a captured notification can't be replayed later.
 */
export function signPayload(rawBody, secret, t = Math.floor(Date.now() / 1000)) {
  const v1 = crypto.createHmac("sha256", secret).update(`${t}.${rawBody}`, "utf8").digest("hex");
  return `t=${t},v1=${v1}`;
}

export function verifyWebhook(rawBody, header, secret, { toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000) } = {}) {
  if (!secret) throw new StripeError("STRIPE_WEBHOOK_SECRET isn't set.", 500);
  if (!header || typeof header !== "string") throw new StripeError("Missing signature.", 400);
  let t = null;
  const sigs = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") t = Number(v);
    else if (k === "v1") sigs.push(v);
  }
  if (!Number.isFinite(t) || sigs.length === 0) throw new StripeError("Malformed signature.", 400);
  if (Math.abs(nowSec - t) > toleranceSec) throw new StripeError("Signature too old.", 400);
  const expected = crypto.createHmac("sha256", secret).update(`${t}.${rawBody}`, "utf8").digest("hex");
  if (!sigs.some((s) => safeEqual(s, expected))) throw new StripeError("Signature doesn't match.", 400);
  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    throw new StripeError("Body isn't JSON.", 400);
  }
  if (!event || typeof event.id !== "string" || typeof event.type !== "string") throw new StripeError("Not an event.", 400);
  return event;
}
