import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hit } from "@/lib/security/ratelimit.js";
import { clientInfo } from "@/lib/security/crypto.js";
import { loadLink, linkContext, recordSignature, bookQuote, startCheckout } from "@/lib/payments/flow.js";
import { cleanSignerName } from "@/lib/payments/math.js";
import { queueAndSend } from "@/lib/email/outbox.js";
import { rentalConflicts } from "@/lib/capacity.js";

/*
 * Public: a client signs a quote from its link. The deposit is worked out here
 * from the saved quote, never taken from the browser. With card payments on,
 * the answer carries the Stripe checkout address to send them to.
 */
export async function POST(request, { params }) {
  const { token } = await params;
  const sql = await db();
  if (!globalThis.__pfSchemaReady7) return NextResponse.json({ error: "Signing isn't available right now. Try again in a minute." }, { status: 503 });
  const { ip, ua } = clientInfo(request);

  const [perIp, perLink] = await Promise.all([
    hit(sql, `sign:ip:${ip || "unknown"}`, 10, 600),
    hit(sql, `sign:link:${String(token).slice(0, 40)}`, 20, 3600),
  ]);
  if (!perIp.ok || !perLink.ok) {
    return NextResponse.json({ error: "Too many tries. Wait a few minutes and try again." }, { status: 429 });
  }

  const inv = await loadLink(sql, token);
  if (!inv || inv.kind !== "quote") return NextResponse.json({ error: "This quote link isn't valid." }, { status: 404 });

  const b = await request.json().catch(() => ({}));
  const name = cleanSignerName(b.name);
  if (name.length < 2) return NextResponse.json({ error: "Type your full name to sign." }, { status: 400 });
  if (b.agree !== true) return NextResponse.json({ error: "Tick the box to accept the quote and the booking terms." }, { status: 400 });

  const ctx = await linkContext(sql, inv);
  const { state, settings, abilities } = ctx;
  if (state.phase !== "sign") {
    const why = {
      expired: "This quote has expired. Ask the studio for a new one.",
      closed: "This quote is no longer open.",
      booked: "This quote is already accepted.",
      pay: "This quote is already signed.",
      awaiting: "This quote is already signed.",
    }[state.phase] || "This quote can't be signed online.";
    return NextResponse.json({ error: why, phase: state.phase }, { status: 409 });
  }
  // the client signs exactly the version they were looking at
  if (String(b.fingerprint || "") !== state.fingerprint) {
    return NextResponse.json({ error: "This quote was just updated. Reload the page to see the latest version, then sign.", stale: true }, { status: 409 });
  }

  // a rented piece someone else booked since this quote went out can't be promised twice
  const taken = await rentalConflicts(sql, inv);
  if (taken.length) {
    const t = taken[0];
    const what = t.missing ? "One of the rented pieces on this quote" : `The ${t.name}`;
    return NextResponse.json({
      error: `${what} is no longer free for that date. Call or message the studio: they'll offer another option before you sign.`,
      rentals: true,
    }, { status: 409 });
  }

  try {
    const sig = await recordSignature(sql, inv, {
      name, ip, ua, terms: settings.terms, fingerprint: state.fingerprint, total: state.total, deposit: state.deposit,
    });

    if (state.depositDue <= 0) {
      await bookQuote(sql, inv.id);
      await queueAndSend(sql, {
        kind: "booked", to: inv.customer_email, toName: inv.customer_name, customerId: inv.customer_id,
        invoiceId: inv.id, dedupeKey: `booked:${inv.id}`,
      }, { origin: new URL(request.url).origin });
      return NextResponse.json({ ok: true, booked: true });
    }
    if (!abilities.cards) return NextResponse.json({ ok: true, signed: true });

    const fresh = { ...inv, status: "signed" };
    const { url } = await startCheckout(sql, fresh, {
      purpose: "deposit", amount: state.depositDue, signatureId: sig.id, origin: new URL(request.url).origin,
    });
    return NextResponse.json({ ok: true, signed: true, url });
  } catch (err) {
    console.error("quote sign error", err);
    // the signature is kept even if the card page couldn't open; the link offers "Pay" next time
    return NextResponse.json({
      ok: false, signed: true,
      error: err?.status === 503 || err?.status === 502
        ? "You've signed. The card page couldn't open just now, so reload in a minute and pay from this page."
        : "You've signed, but the card page couldn't open. Reload this page to pay the deposit.",
    }, { status: 502 });
  }
}
