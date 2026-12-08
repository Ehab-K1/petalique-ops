import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { runHousekeeping } from "@/lib/housekeeping";
import { logActivity } from "@/lib/activity";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* POST — run the daily upkeep now (Settings → System). Every job is safe to repeat. */
export async function POST() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Only an admin can run the upkeep." }, { status: 403 });
  const sql = await db();
  const result = await runHousekeeping(sql, { force: true, source: "manual" });
  const failed = Object.entries(result || {}).filter(([, v]) => v === "error").map(([k]) => k);
  await logActivity(sql, user, "updated", "settings", null, `ran the daily upkeep by hand${failed.length ? ` (${failed.length} job${failed.length === 1 ? "" : "s"} failed)` : ""}`);
  return NextResponse.json({ ok: true, result, failed });
}
