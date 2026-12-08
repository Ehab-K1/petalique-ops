import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { todayISO } from "@/lib/dates";
import { userCan } from "@/lib/app-perms";

export async function POST(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const b = await request.json();
  if (!b.name) return NextResponse.json({ error: "Name is required." }, { status: 400 });
  const sql = await db();
  const rows = await sql`
    INSERT INTO customers (name, phone, email, type, company, notes)
    VALUES (${String(b.name).trim()}, ${String(b.phone || "").trim()},
            ${String(b.email || "").trim().toLowerCase()},
            ${b.type || "retail"}, ${String(b.company || "").trim()},
            ${String(b.notes || "").trim()})
    RETURNING id`;
  await logActivity(sql, user, "created", "customer", rows[0].id,
    `added customer ${String(b.name).trim()}`);
  return NextResponse.json({ ok: true, id: rows[0].id });
}

export async function PATCH(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const b = await request.json();
  if (!b.id) return NextResponse.json({ error: "Missing id." }, { status: 400 });
  const sql = await db();
  const id = parseInt(b.id, 10);

  try {

  if (b.restore) {
    await sql`UPDATE customers SET deleted_at = NULL WHERE id = ${id}`;
    await logActivity(sql, user, "restored", "customer", id, `restored customer #${id}`);
    return NextResponse.json({ ok: true });
  }

  // Merge duplicates: move every order, invoice and payment from `merge_from`
  // onto this customer, then trash the duplicate. Fixes double-entry mistakes
  // without losing any history.
  if (b.merge_from) {
    const fromId = parseInt(b.merge_from, 10);
    if (fromId === id) return NextResponse.json({ error: "Cannot merge a customer into itself." }, { status: 400 });
    const [keep] = await sql`SELECT * FROM customers WHERE id = ${id}`;
    const [dup] = await sql`SELECT * FROM customers WHERE id = ${fromId}`;
    if (!keep || !dup) return NextResponse.json({ error: "Customer not found." }, { status: 404 });
    await sql`UPDATE orders SET customer_id = ${id} WHERE customer_id = ${fromId}`;
    await sql`UPDATE invoices SET customer_id = ${id} WHERE customer_id = ${fromId}`;
    await sql`UPDATE payments SET customer_id = ${id} WHERE customer_id = ${fromId}`;
    if (globalThis.__pfSchemaReady4) {
      // CRM links follow the merge too
      await sql`UPDATE opportunities SET customer_id = ${id} WHERE customer_id = ${fromId}`;
      await sql`UPDATE contacts SET customer_id = ${id} WHERE customer_id = ${fromId}`;
      await sql`UPDATE accounts SET customer_id = ${id} WHERE customer_id = ${fromId}`;
      await sql`UPDATE tasks SET customer_id = ${id} WHERE customer_id = ${fromId}`;
      await sql`UPDATE sales_activities SET customer_id = ${id} WHERE customer_id = ${fromId}`;
    }
    // keep any contact info the duplicate had that the keeper lacks
    await sql`UPDATE customers SET
      phone = CASE WHEN COALESCE(phone,'') = '' THEN ${dup.phone || ""} ELSE phone END,
      email = CASE WHEN COALESCE(email,'') = '' THEN ${dup.email || ""} ELSE email END,
      company = CASE WHEN COALESCE(company,'') = '' THEN ${dup.company || ""} ELSE company END,
      notes = CASE WHEN COALESCE(${dup.notes || ""},'') = '' THEN notes
                   ELSE trim(both E'\n' from COALESCE(notes,'') || E'\n' || ${"[merged] " + (dup.notes || "")}) END
      WHERE id = ${id}`;
    await sql`UPDATE customers SET deleted_at = now() WHERE id = ${fromId}`;
    await logActivity(sql, user, "merged", "customer", id,
      `merged ${dup.name} into ${keep.name}`, { merged_from: fromId });
    return NextResponse.json({ ok: true });
  }

  if (b.edit) {
    if (!b.name) return NextResponse.json({ error: "Name is required." }, { status: 400 });
    await sql`UPDATE customers SET
      name = ${String(b.name).trim()},
      phone = ${String(b.phone || "").trim()},
      email = ${String(b.email || "").trim().toLowerCase()},
      type = ${b.type || "retail"},
      company = ${String(b.company || "").trim()},
      notes = ${String(b.notes || "").trim()}
      WHERE id = ${id}`;
    await logActivity(sql, user, "updated", "customer", id,
      `updated customer ${String(b.name).trim()}`);
    return NextResponse.json({ ok: true });
  }

  // Relationship profile (v4): category, preferences, consent, key dates
  if (b.crm_profile) {
    const md = (v) => (/^\d{1,2}-\d{1,2}$/.test(String(v || "").trim()) ? String(v).trim().split("-").map((x) => x.padStart(2, "0")).join("-") : "");
    const occasions = Array.isArray(b.occasions)
      ? b.occasions.map((o) => ({ label: String(o.label || "").trim().slice(0, 60), date: md(o.date) })).filter((o) => o.label && o.date).slice(0, 12)
      : [];
    const cats = ["", "new", "returning", "vip", "wholesale", "corporate", "event_planner", "retailer"];
    const consent = ["none", "implied", "express", "unsubscribed"].includes(b.consent_type) ? b.consent_type : "none";
    await sql`UPDATE customers SET
      category = ${cats.includes(b.category) ? b.category || null : null},
      preferred_flowers = ${String(b.preferred_flowers || "").slice(0, 300)},
      preferred_colours = ${String(b.preferred_colours || "").slice(0, 200)},
      preferred_channel = ${String(b.preferred_channel || "").slice(0, 40)},
      consent_type = ${consent},
      consent_date = CASE WHEN consent_type IS DISTINCT FROM ${consent} THEN ${todayISO()}::date ELSE consent_date END,
      birthday = ${md(b.birthday)}, anniversary = ${md(b.anniversary)},
      occasions = ${JSON.stringify(occasions)}, updated_at = now()
      WHERE id = ${id}`;
    if (!b.category) {
      const { refreshCustomerCategory } = await import("@/lib/crm");
      await refreshCustomerCategory(sql, id);
    }
    if (consent === "unsubscribed") {
      const { stopCadence } = await import("@/lib/crm");
      await sql`UPDATE contacts SET consent_type = 'unsubscribed', consent_date = ${todayISO()}::date WHERE customer_id = ${id}`;
      const opps = await sql`SELECT id FROM opportunities WHERE customer_id = ${id}`;
      for (const o of opps) await stopCadence(sql, o.id, "cancelled", "Customer opted out");
    }
    await logActivity(sql, user, "updated", "customer", id, `updated relationship profile`);
    return NextResponse.json({ ok: true });
  }

  if (b.notes !== undefined) {
    await sql`UPDATE customers SET notes = ${String(b.notes)} WHERE id = ${id}`;
  }
  if (b.type !== undefined) {
    await sql`UPDATE customers SET type = ${b.type} WHERE id = ${id}`;
  }
  return NextResponse.json({ ok: true });

  } catch (err) {
    console.error("customers PATCH error", err);
    return NextResponse.json({ error: err.message || "Something went wrong." }, { status: 500 });
  }
}

export async function DELETE(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const b = await request.json();
  if (!b.id) return NextResponse.json({ error: "Missing id." }, { status: 400 });
  const sql = await db();
  if (!(await userCan(sql, user, "records.delete"))) {
    return NextResponse.json({ error: "Your role can't move customers to the trash. Ask the studio owner if this one needs to go." }, { status: 403 });
  }
  const [c] = await sql`UPDATE customers SET deleted_at = now() WHERE id = ${b.id} RETURNING name`;
  await logActivity(sql, user, "deleted", "customer", parseInt(b.id, 10),
    `moved customer ${c?.name || `#${b.id}`} to trash`);
  return NextResponse.json({ ok: true, undoable: true });
}
