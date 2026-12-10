import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hit } from "@/lib/security/ratelimit.js";
import { clientInfo } from "@/lib/security/crypto.js";
import { loadLink, linkContext, startCheckout } from "@/lib/payments/flow.js";

/*
 * Public: open the card page for a signed quote's deposit, a booking's balance, or an invoice's balance.
 * The amount always comes from the saved document.
 */
export async function POST(request, { params }) {
  const { token } = await params;
  const sql = await db();
  if (!globalThis.__pfSchemaReady7) return NextResponse.json({ error: "Card payments aren't available right now. Try again in a minute." }, { status: 503 });
  const { ip } = clientInfo(request);
  const [perIp, perLink] = await Promise.all([
    hit(sql, `pay:ip:${ip || "unknown"}`, 30, 600),
    hit(sql, `pay:link:${String(token).slice(0, 40)}`, 20, 3600),
  ]);
  if (!perIp.ok || !perLink.ok) return NextResponse.json({ error: "Too many tries. Wait a few minutes and try again." }, { status: 429 });

  const inv = await loadLink(sql, token);
  if (!inv) return NextResponse.json({ error: "This link isn't valid." }, { status: 404 });
  const { state, signature } = await linkContext(sql, inv);

  let purpose, amount;
  if (state.phase === "pay") {
    purpose = "deposit";
    amount = state.depositDue;
  } else if (state.phase === "pay_balance" || (state.phase === "booked" && state.canPayBalance)) {
    purpose = "balance";
    amount = state.balance;
  } else {
    const why = {
      sign: "Sign the quote first.",
      booked: state.balance > 0.004 && state.invoiceExists ? "Pay the balance on your invoice's link." : state.balance > 0.004 ? "Card payments aren't switched on. The studio will be in touch about the balance." : "This booking is paid in full.",
      paid: "This invoice is already paid.",
      awaiting: "Card payments aren't switched on. The studio will be in touch about payment.",
    }[state.phase] || "There's nothing to pay on this link right now.";
    return NextResponse.json({ error: why, phase: state.phase }, { status: 409 });
  }

  try {
    const { url } = await startCheckout(sql, inv, { purpose, amount, signatureId: signature?.id || null, origin: new URL(request.url).origin });
    return NextResponse.json({ ok: true, url });
  } catch (err) {
    console.error("checkout error", err);
    return NextResponse.json({ error: "The card page couldn't open just now. Try again in a minute." }, { status: 502 });
  }
}
