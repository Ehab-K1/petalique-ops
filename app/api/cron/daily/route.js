import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { runHousekeeping } from "@/lib/housekeeping";

export const dynamic = "force-dynamic";

/*
 * Daily upkeep (Vercel Cron, see vercel.json): occasion reminders, contract
 * renewals, recurring purchase orders, expired quotes, overdue PO payments.
 * Every job is idempotent, so a retry or a manual run is always safe.
 * Set CRON_SECRET in Vercel → Vercel sends it as a Bearer token.
 */
export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") || "";
  if (secret ? auth !== `Bearer ${secret}` : !/vercel-cron/i.test(request.headers.get("user-agent") || "")) {
    return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  }
  const sql = await db();
  const result = await runHousekeeping(sql, { force: true });
  return NextResponse.json({ ok: true, result });
}
