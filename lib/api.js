import { NextResponse } from "next/server";
import { db, getCrmSettings } from "./db";
import { getSessionUser } from "./auth";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function fail(status, message) {
  throw new HttpError(status, message);
}

/*
 * Wraps a route handler with: session check, DB handle, CRM settings, JSON body
 * parsing and uniform error responses. Handlers return plain objects.
 */
export function route(fn) {
  return async (request, ctx) => {
    try {
      const user = await getSessionUser();
      if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
      const sql = await db();
      const crm = await getCrmSettings(sql);
      const body = request.method === "GET" ? {} : await request.json().catch(() => ({}));
      const url = new URL(request.url);
      const params = ctx?.params ? await ctx.params : {};
      const out = await fn({ request, user, sql, crm, body, url, params });
      if (out instanceof Response) return out;
      return NextResponse.json(out ?? { ok: true });
    } catch (err) {
      if (err instanceof HttpError) {
        return NextResponse.json({ error: err.message }, { status: err.status });
      }
      console.error("API error", request.method, request.url, err);
      return NextResponse.json({ error: "Something went wrong. Please try again — if it keeps happening, let the owner know." }, { status: 500 });
    }
  };
}

/*
 * Idempotency: the client sends one key per user intent (e.g. a "Convert"
 * click). A retry or double-click with the same key gets the first result
 * back instead of doing the work again.
 */
export async function withIdempotency(sql, key, scope, fn) {
  const k = String(key || "").slice(0, 100);
  if (!k) return fn();
  const claimed = await sql`INSERT INTO idempotency_keys (key, scope) VALUES (${k}, ${scope})
    ON CONFLICT (key) DO NOTHING RETURNING key`;
  if (claimed.length === 0) {
    const [row] = await sql`SELECT result FROM idempotency_keys WHERE key = ${k}`;
    if (row?.result) return { ...row.result, replayed: true };
    fail(409, "That action is already being processed — give it a second.");
  }
  try {
    const result = await fn();
    await sql`UPDATE idempotency_keys SET result = ${JSON.stringify(result ?? { ok: true })} WHERE key = ${k}`;
    return result;
  } catch (err) {
    await sql`DELETE FROM idempotency_keys WHERE key = ${k}`;
    throw err;
  }
}

/*
 * Ownership changes: staff may take a record themselves or leave it as is;
 * handing a record to someone else needs the reassign permission.
 */
export function assertOwnerChange(user, crm, fromOwner, toOwner, can) {
  if (toOwner == null || Number(toOwner) === Number(fromOwner) || Number(toOwner) === Number(user.id)) return;
  if (!can(user, "crm.reassign", crm)) fail(403, "Only an owner or manager can assign this to someone else.");
}

/* Input cleaners */
export const str = (v, max = 500) => String(v ?? "").trim().slice(0, max);
export const num = (v) => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));
export const int = (v) => (v === "" || v == null || isNaN(parseInt(v, 10)) ? null : parseInt(v, 10));
// DATE columns read back from Postgres arrive as Date objects — normalise both shapes
export const dateOrNull = (v) => {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v || "").slice(0, 10)) ? String(v).slice(0, 10) : null;
};
export const oneOf = (v, list, dflt) => (list.includes(v) ? v : dflt);
