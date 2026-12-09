import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { runHousekeeping } from "@/lib/housekeeping";
import { safeEqual } from "@/lib/security/crypto.js";
import { hit } from "@/lib/security/ratelimit.js";

export const dynamic = "force-dynamic";

/*
 * Daily upkeep (Vercel Cron, see vercel.json): occasion reminders, contract
 * renewals, recurring purchase orders, expired quotes, overdue PO payments,
 * and clearing out old sign-in records. Every job is idempotent, so a retry or
 * a manual run is always safe.
 * Set CRON_SECRET in Vercel → Vercel sends it as a Bearer token. Without it the
 * route only answers Vercel's cron user agent, and at most a few times an hour.
 */
export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") || "";
  const allowed = secret
    ? safeEqual(auth, `Bearer ${secret}`)
    : /vercel-cron/i.test(request.headers.get("user-agent") || "");
  if (!allowed) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  const sql = await db();
  if (!secret && !(await hit(sql, "cron:daily", 3, 3600)).ok) {
    return NextResponse.json({ error: "Already ran recently." }, { status: 429 });
  }
  const result = await runHousekeeping(sql, { force: true });
  return NextResponse.json({ ok: true, result });
}
