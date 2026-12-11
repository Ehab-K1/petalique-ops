/*
 * Sending through Resend (resend.com) over its HTTP API, with no library.
 * RESEND_API_KEY lives in Vercel; EMAIL_API_BASE points tests at a stand-in.
 */
export function emailConfig(env = process.env) {
  const key = String(env.RESEND_API_KEY || "").trim();
  return {
    ready: /^re_[A-Za-z0-9_]{8,}$/.test(key) || (!!env.EMAIL_API_BASE && key.length > 0),
    key,
    base: String(env.EMAIL_API_BASE || "https://api.resend.com").replace(/\/+$/, ""),
  };
}

export class EmailError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
    // worth trying again later: rate limits and the provider's own trouble
    this.retry = status === 429 || status >= 500 || status === 0;
  }
}

export async function sendEmail({ from, to, subject, html, text, replyTo, headers, idempotencyKey }) {
  const cfg = emailConfig();
  if (!cfg.ready) throw new EmailError("RESEND_API_KEY isn't set.", 0);
  let res;
  try {
    res = await fetch(`${cfg.base}/emails`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${cfg.key}`,
        "content-type": "application/json",
        ...(idempotencyKey ? { "idempotency-key": String(idempotencyKey).slice(0, 256) } : {}),
      },
      body: JSON.stringify({ from, to: [to], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}), ...(headers ? { headers } : {}) }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    throw new EmailError(`Couldn't reach the email service (${err?.name === "TimeoutError" ? "timed out" : "network"}).`, 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.message || data?.error?.message || `The email service answered ${res.status}.`;
    throw new EmailError(String(msg).slice(0, 300), res.status);
  }
  return { id: String(data.id || "") };
}
