import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { todayISO } from "@/lib/dates";
import { getAppPerms, appCan } from "@/lib/app-perms";

async function allowed(sql, user, perm = "expenses.manage") {
  const perms = await getAppPerms(sql);
  return appCan(user, "expenses.manage", perms) && (perm === "expenses.manage" || appCan(user, perm, perms));
}
const denied = () => NextResponse.json({ error: "Your role can't change expenses. Ask the owner if you need to." }, { status: 403 });

function clean(b) {
  return {
    category: String(b.category || "other"),
    description: String(b.description || "").trim(),
    vendor: String(b.vendor || "").trim(),
    amount: Number(b.amount) || 0,
    expense_date: b.expense_date || todayISO(),
    method: String(b.method || "").trim(),
    recurring: Boolean(b.recurring),
    notes: String(b.notes || "").trim(),
    tax_amount: b.tax_amount === "" || b.tax_amount == null || !Number.isFinite(Number(b.tax_amount)) ? null : Math.max(0, Number(b.tax_amount)),
  };
}

export async function POST(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const b = await request.json();
  const e = clean(b);
  if (!e.description) return NextResponse.json({ error: "A description is required." }, { status: 400 });
  if (!e.amount || e.amount <= 0) return NextResponse.json({ error: "A positive amount is required." }, { status: 400 });
  const sql = await db();
  if (!(await allowed(sql, user))) return denied();
  if (e.tax_amount != null && e.tax_amount > e.amount) return NextResponse.json({ error: "The HST can't be more than the total." }, { status: 400 });
  const rows = await sql`
    INSERT INTO expenses (category, description, vendor, amount, expense_date, method, recurring, notes, tax_amount)
    VALUES (${e.category}, ${e.description}, ${e.vendor}, ${e.amount}, ${e.expense_date},
            ${e.method}, ${e.recurring}, ${e.notes}, ${e.tax_amount})
    RETURNING id`;
  await logActivity(sql, user, "created", "expense", rows[0].id, `logged an expense: ${e.description} ($${e.amount.toFixed(2)})`);
  return NextResponse.json({ ok: true, id: rows[0].id });
}

export async function PATCH(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const b = await request.json();
  if (!b.id) return NextResponse.json({ error: "Missing id." }, { status: 400 });
  if (b.restore) {
    const sql = await db();
    if (!(await allowed(sql, user))) return denied();
    await sql`UPDATE expenses SET deleted_at = NULL WHERE id = ${b.id}`;
    await logActivity(sql, user, "restored", "expense", parseInt(b.id, 10), `restored expense #${b.id}`);
    return NextResponse.json({ ok: true });
  }
  const e = clean(b);
  if (!e.description) return NextResponse.json({ error: "A description is required." }, { status: 400 });
  if (!e.amount || e.amount <= 0) return NextResponse.json({ error: "A positive amount is required." }, { status: 400 });
  const sql = await db();
  if (!(await allowed(sql, user))) return denied();
  if (e.tax_amount != null && e.tax_amount > e.amount) return NextResponse.json({ error: "The HST can't be more than the total." }, { status: 400 });
  await sql`UPDATE expenses SET
    tax_amount = ${e.tax_amount},
    category = ${e.category},
    description = ${e.description},
    vendor = ${e.vendor},
    amount = ${e.amount},
    expense_date = ${e.expense_date},
    method = ${e.method},
    recurring = ${e.recurring},
    notes = ${e.notes}
    WHERE id = ${b.id}`;
  await logActivity(sql, user, "updated", "expense", parseInt(b.id, 10), `edited expense “${e.description}”`);
  return NextResponse.json({ ok: true });
}

export async function DELETE(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const b = await request.json();
  if (!b.id) return NextResponse.json({ error: "Missing id." }, { status: 400 });
  const sql = await db();
  if (!(await allowed(sql, user, "records.delete"))) {
    return NextResponse.json({ error: "Your role can't delete expenses. Ask the owner if one needs to go." }, { status: 403 });
  }
  const [e] = await sql`UPDATE expenses SET deleted_at = now() WHERE id = ${b.id} RETURNING description`;
  await logActivity(sql, user, "deleted", "expense", parseInt(b.id, 10),
    `moved expense ${e?.description ? `“${e.description}”` : `#${b.id}`} to trash`);
  return NextResponse.json({ ok: true, undoable: true });
}
