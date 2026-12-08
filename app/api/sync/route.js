import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { parseSessionValue, SESSION_COOKIE } from "@/lib/auth";

export const dynamic = "force-dynamic";

/*
 * Change feed for live refresh. A Postgres trigger bumps a per-table counter
 * on every write (from any page, any user, the public form, cron). Open pages
 * poll this tiny endpoint and re-render only when something actually changed.
 */
export async function GET() {
  // Signature check only (no users lookup): this runs every few seconds per open
  // tab, so it costs exactly one tiny query. It only reveals change counters.
  const store = await cookies();
  if (!parseSessionValue(store.get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }
  const sql = await db();
  const rows = await sql`SELECT scope, version FROM sync_state`;
  const scopes = Object.fromEntries(rows.map((r) => [r.scope, Number(r.version)]));
  const v = rows.reduce((s, r) => s + Number(r.version), 0);
  return NextResponse.json({ v, scopes }, { headers: { "Cache-Control": "no-store" } });
}
