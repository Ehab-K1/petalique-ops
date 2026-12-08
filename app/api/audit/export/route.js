import { getSessionUser } from "@/lib/auth";
import { db, getBusiness } from "@/lib/db";
import { appCan } from "@/lib/app-perms";
import { auditFilters, loadAudit, AUDIT_COLUMNS, auditCsvRows, isFiltered } from "@/lib/audit";
import { toCSV } from "@/lib/reports";
import { logActivity } from "@/lib/activity";
import { todayISO } from "@/lib/dates";

export const dynamic = "force-dynamic";

const MAX_ROWS = 20000;

/* GET /api/audit/export?who=…&area=…&from=… — the filtered audit log as a spreadsheet */
export async function GET(request) {
  const user = await getSessionUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  if (!appCan(user, "audit.view") || !appCan(user, "data.export")) {
    return new Response("Your role can't download the audit log.", { status: 403 });
  }
  const sql = await db();
  const url = new URL(request.url);
  const f = auditFilters(Object.fromEntries(url.searchParams.entries()));
  const { rows, total } = await loadAudit(sql, f, { limit: MAX_ROWS, offset: 0 });

  const business = await getBusiness(sql);
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const filename = `${slug(business.name || "studio")}-${f.area === "signin" ? "sign-ins" : "audit-log"}-${todayISO()}.csv`;
  await logActivity(sql, user, "exported", "report", null,
    `downloaded the ${f.area === "signin" ? "sign-in history" : "audit log"} (${rows.length.toLocaleString("en-CA")} row${rows.length === 1 ? "" : "s"}${isFiltered(f) ? ", filtered" : ""})`,
    { audit: true, total });
  return new Response(toCSV(AUDIT_COLUMNS, auditCsvRows(rows)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
