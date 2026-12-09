import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";

/*
 * The breach record PIPEDA asks every business to keep: each incident where
 * personal information was lost, accessed or shared without authorization,
 * kept for at least 24 months. Admins add and update entries; nobody can
 * delete one.
 */
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const RISKS = ["yes", "no", "unsure"];

function clean(b) {
  const text = (v, max) => String(v ?? "").trim().slice(0, max);
  const day = (v) => (ISO.test(String(v || "")) ? String(v) : null);
  const n = Number(b.people_affected);
  return {
    discovered_on: day(b.discovered_on),
    occurred: text(b.occurred, 200),
    summary: text(b.summary, 2000),
    information: text(b.information, 1000),
    people_affected: Number.isFinite(n) && n >= 0 && String(b.people_affected ?? "") !== "" ? Math.round(n) : null,
    risk: RISKS.includes(b.risk) ? b.risk : "unsure",
    risk_reasoning: text(b.risk_reasoning, 2000),
    steps_taken: text(b.steps_taken, 2000),
    reported_on: day(b.reported_on),
    notified_on: day(b.notified_on),
  };
}

async function admin() {
  const user = await getSessionUser();
  if (!user) return [null, NextResponse.json({ error: "Not signed in." }, { status: 401 })];
  if (user.role !== "admin") return [null, NextResponse.json({ error: "Only an admin can see the incident record." }, { status: 403 })];
  return [user, null];
}

export async function GET() {
  const [user, err] = await admin();
  if (err) return err;
  const sql = await db();
  const rows = await sql`SELECT * FROM privacy_incidents ORDER BY discovered_on DESC, id DESC`;
  return NextResponse.json({ incidents: rows, by: user.id });
}

export async function POST(request) {
  const [user, err] = await admin();
  if (err) return err;
  const c = clean(await request.json().catch(() => ({})));
  if (!c.discovered_on || !c.summary) return NextResponse.json({ error: "Add the date it was found and what happened." }, { status: 400 });
  const sql = await db();
  const [row] = await sql`INSERT INTO privacy_incidents
      (discovered_on, occurred, summary, information, people_affected, risk, risk_reasoning, steps_taken,
       reported_on, notified_on, created_by, created_by_name)
    VALUES (${c.discovered_on}, ${c.occurred}, ${c.summary}, ${c.information}, ${c.people_affected}, ${c.risk},
       ${c.risk_reasoning}, ${c.steps_taken}, ${c.reported_on}, ${c.notified_on}, ${user.id}, ${user.name})
    RETURNING id`;
  await logActivity(sql, user, "created", "settings", null, `recorded privacy incident #${row.id}`);
  return NextResponse.json({ ok: true, id: row.id });
}

export async function PATCH(request) {
  const [user, err] = await admin();
  if (err) return err;
  const b = await request.json().catch(() => ({}));
  const id = Number(b.id);
  const c = clean(b);
  if (!id || !c.discovered_on || !c.summary) return NextResponse.json({ error: "Add the date it was found and what happened." }, { status: 400 });
  const sql = await db();
  const r = await sql`UPDATE privacy_incidents SET discovered_on = ${c.discovered_on}, occurred = ${c.occurred},
      summary = ${c.summary}, information = ${c.information}, people_affected = ${c.people_affected}, risk = ${c.risk},
      risk_reasoning = ${c.risk_reasoning}, steps_taken = ${c.steps_taken}, reported_on = ${c.reported_on},
      notified_on = ${c.notified_on}, updated_at = now()
    WHERE id = ${id} RETURNING id`;
  if (!r.length) return NextResponse.json({ error: "That incident isn't on record." }, { status: 404 });
  await logActivity(sql, user, "updated", "settings", null, `updated privacy incident #${id}`);
  return NextResponse.json({ ok: true });
}
