/*
 * Shared by the e2e scripts: sign in through every step the server asks for
 * (two-step code, two-step setup, choosing a new password) and keep the cookie.
 */
import { totp } from "../lib/security/totp.js";

export const BASE = process.env.BASE || "http://localhost:3000";

export function refuseProduction() {
  if (/vercel\.app|petalique/i.test(BASE) && !process.env.I_KNOW_THIS_IS_NOT_PROD) {
    console.error("Refusing to run against what looks like production. Set BASE to a local or staging server.");
    process.exit(1);
  }
}

const cookieOf = (res) => {
  const raw = res.headers.get("set-cookie");
  if (!raw) return null;
  const first = raw.split(/,(?=\s*[^;]+=)/).map((c) => c.split(";")[0].trim()).find((c) => /session=/.test(c) && !/=$/.test(c));
  return first || null;
};

async function post(path, body, extraHeaders = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST", headers: { "content-type": "application/json", ...extraHeaders }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

/* Sign in, answering every step. Returns { cookie, secret, recoveryCodes, password, status, data }.
   opts.secret: base32 authenticator key, if two-step is already on
   opts.newPassword: used if the server asks for a new password */
export async function signIn(email, password, opts = {}) {
  let { res, data } = await post("/api/auth/login", { email, password, remember: !!opts.remember }, opts.headers);
  const out = { cookie: cookieOf(res), secret: opts.secret || null, recoveryCodes: null, password, status: res.status, data };
  let guard = 0;
  while (res.ok && data.step && guard++ < 5) {
    let body;
    if (data.step === "setup") {
      out.secret = String(data.key).replace(/\s/g, "").toUpperCase();
      body = { ticket: data.ticket, code: totp(out.secret) };
    } else if (data.step === "code") {
      if (!out.secret) break; // the caller didn't say how to answer: stop here and report the step
      body = { ticket: data.ticket, code: totp(out.secret) };
    } else if (data.step === "password") {
      if (!opts.newPassword) break;
      body = { ticket: data.ticket, password: opts.newPassword };
      out.password = opts.newPassword;
    }
    let r = await post("/api/auth/login/step", body, opts.headers);
    // a code can only be used once. When back-to-back sign-ins already used this 30-second code (and the
    // next one), wait for the next step: the server accepts one step of drift either way.
    if (data.step === "code") {
      for (let attempt = 0; !r.res.ok && r.data.reused && attempt < 2; attempt++) {
        if (attempt === 1) await new Promise((ok) => setTimeout(ok, 30_000 - (Date.now() % 30_000) + 1000));
        r = await post("/api/auth/login/step", { ...body, code: totp(out.secret, Date.now() + 30_000) }, opts.headers);
      }
    }
    res = r.res;
    data = r.data;
    if (data.recoveryCodes) out.recoveryCodes = data.recoveryCodes;
    out.cookie = cookieOf(res) || out.cookie;
    out.status = res.status;
    out.data = data;
  }
  return out;
}

/* A client that sends the session cookie and keeps any newer one */
export function client(cookie) {
  let jar = cookie;
  return async (method, path, body, raw = false) => {
    const r = await fetch(`${BASE}${path}`, {
      method, headers: { "content-type": "application/json", cookie: jar || "" }, body: body ? JSON.stringify(body) : undefined,
    });
    const fresh = cookieOf(r);
    if (fresh) jar = fresh;
    if (raw) return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) };
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  };
}

/* Signed in as someone, or a thrown error with the server's reason */
export async function session(email, password, opts = {}) {
  const s = await signIn(email, password, opts);
  if (!s.cookie || s.status !== 200) throw new Error(`sign-in failed for ${email}: ${s.status} ${JSON.stringify(s.data)}`);
  const call = client(s.cookie);
  call.secret = s.secret;
  call.password = s.password;
  return call;
}

/* The owner account used by the scripts: ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_TOTP (base32) */
export const owner = () => session(process.env.ADMIN_EMAIL || "owner@petalique.com", process.env.ADMIN_PASSWORD || "PetaliqueAdmin1!", {
  secret: process.env.ADMIN_TOTP || null,
  newPassword: process.env.ADMIN_NEW_PASSWORD || null,
});
