import { getSessionUser } from "@/lib/auth";
import { db, getBusiness } from "@/lib/db";
import { DATASETS, tableOf, schemaOf } from "@/lib/backup";
import { toCSV } from "@/lib/reports";
import { zip } from "@/lib/zip";
import { logActivity } from "@/lib/activity";
import { todayISO } from "@/lib/dates";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/* GET /api/admin/backup            → every dataset, zipped
   GET /api/admin/backup?set=orders → one spreadsheet */
export async function GET(request) {
  const user = await getSessionUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  if (user.role !== "admin") return new Response("Only an admin can download backups.", { status: 403 });
  const sql = await db();
  const business = await getBusiness(sql);
  const studio = slug(business.name || "studio") || "studio";
  const today = todayISO();
  const one = new URL(request.url).searchParams.get("set");

  const schema = await schemaOf(sql);
  async function build([key, , , query, table]) {
    const rows = await query(sql);
    const t = tableOf(key, rows, schema[table] || []);
    return { key, rows: rows.length, csv: toCSV(t.columns, t.rows) };
  }

  if (one) {
    const def = DATASETS.find(([k]) => k === one);
    if (!def) return new Response("Unknown dataset", { status: 400 });
    const out = await build(def);
    await logActivity(sql, user, "exported", "backup", null,
      `downloaded the ${def[1]} spreadsheet (${out.rows.toLocaleString("en-CA")} row${out.rows === 1 ? "" : "s"})`, { set: one });
    return new Response(out.csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${studio}-${one}-${today}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const built = [];
  for (const def of DATASETS) built.push(await build(def)); // one at a time: kind to a small database
  const total = built.reduce((s, b) => s + b.rows, 0);
  const readme = [
    `${business.name || "Studio"} — full backup, ${today}`,
    "",
    "One spreadsheet per part of the app. Open any of them in Excel, Numbers or Google Sheets.",
    "Rows in the trash are included; their deleted_at column has the date they were deleted.",
    "Left out on purpose: passwords, sign-in counters, private share links and the photos themselves.",
    "",
    ...built.map((b) => `${b.key}.csv — ${b.rows} row${b.rows === 1 ? "" : "s"}`),
    "",
  ].join("\r\n");
  const body = zip([{ name: "READ ME.txt", data: readme }, ...built.map((b) => ({ name: `${b.key}.csv`, data: b.csv }))]);
  await logActivity(sql, user, "exported", "backup", null,
    `downloaded a full backup (${built.length} spreadsheets, ${total.toLocaleString("en-CA")} rows)`, { sets: built.length, rows: total });
  return new Response(body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${studio}-backup-${today}.zip"`,
      "Content-Length": String(body.length),
      "Cache-Control": "no-store",
    },
  });
}
