import { NextResponse } from "next/server";
import { db, getCrmSettings } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { can, ownerScope } from "@/lib/permissions";
import { buildReport, REPORTS, toCSV } from "@/lib/reports";
import { resolveRange } from "@/lib/metrics";
import { logActivity } from "@/lib/activity";

export const dynamic = "force-dynamic";

/*
 * CSV export, permission-checked on the server: the export setting gates it,
 * whole-business reports need "see everything", and everything else is
 * filtered to the requester's own records when they can't see the team's.
 */
export async function GET(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const sql = await db();
  const crm = await getCrmSettings(sql);
  if (!can(user, "crm.export", crm)) return NextResponse.json({ error: "Exports are switched off for your role." }, { status: 403 });
  const url = new URL(request.url);
  const key = url.searchParams.get("report") || "";
  const scope = ownerScope(user, crm);
  let out;

  if (key === "accounts" || key === "leads") {
    const rows = key === "accounts"
      ? await sql`SELECT a.name, a.industry, a.website, a.phone, a.email, a.address, a.city, a.status, a.lead_source, a.est_monthly_budget,
            a.annual_potential, a.lead_score, u.name AS owner, a.next_follow_up, pc.name AS decision_maker, pc.title AS dm_title, pc.email AS dm_email, pc.phone AS dm_phone
          FROM accounts a LEFT JOIN users u ON u.id = a.owner_id
          LEFT JOIN LATERAL (SELECT * FROM contacts c WHERE c.account_id = a.id AND c.deleted_at IS NULL ORDER BY c.is_primary DESC, c.id LIMIT 1) pc ON true
          WHERE a.deleted_at IS NULL AND (${scope}::int IS NULL OR a.owner_id = ${scope}::int OR a.owner_id IS NULL) ORDER BY a.name`
      : await sql`SELECT c.name, c.phone, c.email, c.instagram, c.occasion, c.requested_arrangement, c.budget, c.required_date, c.status,
            c.lead_source, c.consent_type, u.name AS owner, c.next_follow_up
          FROM contacts c LEFT JOIN users u ON u.id = c.owner_id
          WHERE c.deleted_at IS NULL AND c.kind = 'b2c' AND (${scope}::int IS NULL OR c.owner_id = ${scope}::int OR c.owner_id IS NULL) ORDER BY c.name`;
    const columns = Object.keys(rows[0] || { name: "" }).map((k) => ({ key: k, label: k.replace(/_/g, " ") }));
    out = { columns, rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v]))) };
  } else {
    const def = REPORTS.find((r) => r.key === key);
    if (!def) return NextResponse.json({ error: "Unknown report." }, { status: 400 });
    if (def.team && scope) return NextResponse.json({ error: "This report covers the whole business — ask an owner or manager." }, { status: 403 });
    const range = resolveRange(Object.fromEntries(url.searchParams));
    out = await buildReport(sql, crm, key, { ...range, owner: scope });
  }
  await logActivity(sql, user, "exported", "report", null, `exported ${key} (${out.rows.length} rows)`);
  return new NextResponse(toCSV(out.columns, out.rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="petalique-${key}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
