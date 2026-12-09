import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { verifyWebhook, stripeConfig } from "@/lib/payments/stripe.js";
import { settleCheckout, recordRefund, markCheckoutExpired } from "@/lib/payments/flow.js";

/*
 * Stripe's notifications. Nothing here trusts the body until Stripe's signature
 * checks out against STRIPE_WEBHOOK_SECRET. Each event is handled once; a
 * failure answers 500 so Stripe sends it again later.
 */
export async function POST(request) {
  const cfg = stripeConfig();
  if (!cfg.hasWebhookSecret) return NextResponse.json({ error: "Webhook secret not set." }, { status: 503 });

  const raw = await request.text();
  let event;
  try {
    event = verifyWebhook(raw, request.headers.get("stripe-signature"), cfg.webhookSecret);
  } catch (err) {
    return NextResponse.json({ error: err.message || "Invalid signature." }, { status: 400 });
  }

  const sql = await db();
  if (!globalThis.__pfSchemaReady7) return NextResponse.json({ error: "Not ready." }, { status: 503 });

  // a test-mode event never touches the live app's records, and the reverse
  if (cfg.ready && !!event.livemode !== (cfg.mode === "live")) {
    return NextResponse.json({ ok: true, ignored: "other mode" });
  }

  const fresh = await sql`INSERT INTO webhook_events (id, type, livemode) VALUES (${event.id}, ${event.type}, ${!!event.livemode})
    ON CONFLICT (id) DO NOTHING RETURNING id`;
  if (!fresh[0]) {
    const [seen] = await sql`SELECT processed_at FROM webhook_events WHERE id = ${event.id}`;
    if (seen?.processed_at) return NextResponse.json({ ok: true, duplicate: true });
  }

  try {
    const obj = event.data?.object || {};
    let result = { ignored: "type" };
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        result = await settleCheckout(sql, obj);
        break;
      case "checkout.session.expired":
        await markCheckoutExpired(sql, obj);
        result = { ok: true };
        break;
      case "charge.refunded":
        result = await recordRefund(sql, obj);
        break;
      default:
        break;
    }
    await sql`UPDATE webhook_events SET processed_at = now(), error = '' WHERE id = ${event.id}`;
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    console.error("stripe webhook error", event.type, err);
    await sql`UPDATE webhook_events SET error = ${String(err?.message || err).slice(0, 500)} WHERE id = ${event.id}`;
    return NextResponse.json({ error: "Couldn't process this event." }, { status: 500 });
  }
}
