import { getSessionUser } from "@/lib/auth";
import { db, getBusiness } from "@/lib/db";
import { getAppPerms, appCan } from "@/lib/app-perms";
import { resolvePeriod, comparePeriod } from "@/lib/periods";
import { loadReport, reportTable, REPORT_VIEWS, REPORT_DOWNLOADS } from "@/lib/studio-reports";
import { toCSV } from "@/lib/reports";
import { logActivity } from "@/lib/activity";

export const dynamic = "force-dynamic";

const NO_COMPARE = new Set(["cash", "hst", "operations", "team"]);

/* GET /api/reports/export?view=sales&section=products&range=month&at=… — one table as a spreadsheet */
export async function GET(request) {
  const user = await getSessionUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const sql = await db();
  const perms = await getAppPerms(sql);
  const url = new URL(request.url);
  const q = Object.fromEntries(url.searchParams.entries());
  const viewDef = REPORT_VIEWS.find(([k]) => k === q.view);
  if (!viewDef) return new Response("Unknown report", { status: 400 });
  if (!appCan(user, viewDef[2], perms) || !appCan(user, "data.export", perms)) {
    return new Response("Your role can't download this report.", { status: 403 });
  }
  const section = (REPORT_DOWNLOADS[q.view] || []).find(([s]) => s === q.section);
  if (!section) return new Response("Unknown download", { status: 400 });

  const P = resolvePeriod({ range: q.range || (q.view === "hst" ? "quarter" : "month"), at: q.at, from: q.from, to: q.to });
  const C = NO_COMPARE.has(q.view) ? null : comparePeriod(P, ["previous", "last_year", "none"].includes(q.compare) ? q.compare : "previous");
  const d = await loadReport(sql, q.view, P, C, { basis: q.basis === "cash" ? "cash" : "accrual", finance: appCan(user, "reports.finance", perms) });
  const table = reportTable(q.view, q.section, d, P, C);
  if (!table) return new Response("Nothing to download", { status: 404 });

  const business = await getBusiness(sql);
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const filename = `${slug(business.name || "studio")}-${slug(section[1])}-${P.from}-to-${P.last}.csv`;
  await logActivity(sql, user, "exported", "report", null, `downloaded “${section[1]}” for ${P.label}`, { view: q.view, section: q.section, from: P.from, to: P.last });
  return new Response(toCSV(table.columns, table.rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
