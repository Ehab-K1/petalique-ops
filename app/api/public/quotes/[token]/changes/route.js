import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { hit } from "@/lib/security/ratelimit.js";
import { clientInfo } from "@/lib/security/crypto.js";
import { loadLink, ONLINE } from "@/lib/payments/flow.js";

/* Public: "Ask for changes" on a quote link. The studio sees it in the bell and on the quote. */
export async function POST(request, { params }) {
  const { token } = await params;
  const sql = await db();
  if (!globalThis.__pfSchemaReady7) return NextResponse.json({ error: "This isn't available right now. Try again in a minute." }, { status: 503 });
  const { ip } = clientInfo(request);
  const [perIp, perLink] = await Promise.all([
    hit(sql, `changes:ip:${ip || "unknown"}`, 10, 3600),
    hit(sql, `changes:link:${String(token).slice(0, 40)}`, 5, 86400),
  ]);
  if (!perIp.ok || !perLink.ok) return NextResponse.json({ error: "You've sent several messages already. The studio will reply soon." }, { status: 429 });

  const inv = await loadLink(sql, token);
  if (!inv || inv.kind !== "quote") return NextResponse.json({ error: "This quote link isn't valid." }, { status: 404 });
  if (!["sent", "signed"].includes(inv.status)) {
    return NextResponse.json({ error: "This quote is no longer open for changes. Contact the studio directly." }, { status: 409 });
  }
  const b = await request.json().catch(() => ({}));
  const message = String(b.message || "").replace(/\r\n/g, "\n").trim().slice(0, 2000);
  if (message.length < 3) return NextResponse.json({ error: "Write what you'd like changed." }, { status: 400 });

  await sql`UPDATE invoices SET change_request = ${message}, change_request_at = now() WHERE id = ${inv.id}`;
  await logActivity(sql, ONLINE, "changes", "invoice", inv.id, `${inv.customer_name} asked for changes to ${inv.number}`, { message: message.slice(0, 280) });
  return NextResponse.json({ ok: true });
}
