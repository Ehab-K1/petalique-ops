import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { db } from "@/lib/db";
import { verifyShopifyHmac } from "@/lib/shopify/parse.js";
import { importShopifyOrder, getShopify, shopifyConfig } from "@/lib/shopify/sync.js";

export const dynamic = "force-dynamic";

/*
 * The online store's order notifications (Shopify admin → Settings → Notifications →
 * Webhooks: order creation, order update, order cancellation). Nothing in the body is
 * trusted until it matches the store's signature with SHOPIFY_WEBHOOK_SECRET. Each
 * notification is handled once; a failure answers 500 so the store sends it again.
 */
export async function POST(request) {
  const cfg = shopifyConfig();
  if (!cfg.hasSecret) return NextResponse.json({ error: "Signing key not set." }, { status: 503 });

  const raw = Buffer.from(await request.arrayBuffer());
  if (!verifyShopifyHmac(raw, request.headers.get("x-shopify-hmac-sha256"), cfg.secret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }
  const topic = String(request.headers.get("x-shopify-topic") || "").toLowerCase();
  const shop = String(request.headers.get("x-shopify-shop-domain") || "").toLowerCase();
  const id = request.headers.get("x-shopify-webhook-id") || request.headers.get("x-shopify-event-id")
    || crypto.createHash("sha256").update(raw).digest("hex").slice(0, 40);
  const eventId = `shopify:${String(id).slice(0, 100)}`;

  let payload;
  try {
    payload = JSON.parse(raw.toString("utf8"));
  } catch {
    return NextResponse.json({ error: "Not JSON." }, { status: 400 });
  }

  const sql = await db();
  if (!globalThis.__pfSchemaReady8) return NextResponse.json({ error: "Not ready." }, { status: 503 });

  const fresh = await sql`INSERT INTO webhook_events (id, type, livemode) VALUES (${eventId}, ${topic || "shopify"}, ${!payload?.test})
    ON CONFLICT (id) DO NOTHING RETURNING id`;
  if (!fresh[0]) {
    const [seen] = await sql`SELECT processed_at FROM webhook_events WHERE id = ${eventId}`;
    if (seen?.processed_at) return NextResponse.json({ ok: true, duplicate: true });
  }

  try {
    const settings = await getShopify(sql);
    let result = { action: "ignored", reason: "topic" };
    if (!settings.enabled) result = { action: "ignored", reason: "switched off in Settings" };
    else if (settings.shop && shop && shop !== settings.shop) result = { action: "ignored", reason: "another store" };
    else if (topic.startsWith("orders/")) result = await importShopifyOrder(sql, payload, { topic, shop });
    await sql`UPDATE webhook_events SET processed_at = now(), error = '' WHERE id = ${eventId}`;
    const { parsed, ...out } = result || {};
    return NextResponse.json({ ok: true, ...out });
  } catch (err) {
    console.error("shopify webhook error", topic, err);
    await sql`UPDATE webhook_events SET error = ${String(err?.message || err).slice(0, 500)} WHERE id = ${eventId}`;
    return NextResponse.json({ error: "Couldn't process this notification." }, { status: 500 });
  }
}
