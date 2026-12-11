import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hit } from "@/lib/security/ratelimit.js";
import { clientInfo } from "@/lib/security/crypto.js";
import { unsubscribeCustomer, readUnsubscribeToken } from "@/lib/email/unsubscribe.js";

/*
 * Public: stop review requests and offers for one customer. The link is signed, so
 * it only works for the person it was sent to. Mail apps' one-click button posts
 * "List-Unsubscribe=One-Click" here and gets a plain 200; the page's own button
 * is sent back to the page.
 */
export async function POST(request, { params }) {
  const { token } = await params;
  const sql = await db();
  const { ip } = clientInfo(request);
  if (!(await hit(sql, `unsub:ip:${ip || "unknown"}`, 30, 600)).ok) {
    return NextResponse.json({ error: "Too many tries. Wait a few minutes and try again." }, { status: 429 });
  }
  const customerId = readUnsubscribeToken(token);
  if (!customerId) return NextResponse.json({ error: "This link isn't valid." }, { status: 404 });
  const form = await request.formData().catch(() => null);
  await unsubscribeCustomer(sql, customerId, form?.get("List-Unsubscribe") === "One-Click" ? "one-click button in the email app" : "link in an email");
  if (form?.get("from") === "page") {
    return NextResponse.redirect(new URL(`/u/${token}?done=1`, request.url), 303);
  }
  return new NextResponse("Unsubscribed.", { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
}

/* opening the address in a browser shows the page; nothing changes on a GET (link checkers open links) */
export async function GET(request, { params }) {
  const { token } = await params;
  return NextResponse.redirect(new URL(`/u/${token}`, request.url), 303);
}
