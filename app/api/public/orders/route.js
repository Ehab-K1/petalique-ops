import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { findOrCreateCustomer } from "@/lib/sync";
import { getCrmSettings } from "@/lib/db";
import { leadFromWebOrder } from "@/lib/crm";
import { hit } from "@/lib/security/ratelimit.js";
import { clientInfo } from "@/lib/security/crypto.js";
import { queueAndSend, validEmail } from "@/lib/email/outbox.js";
import { todayISO } from "@/lib/dates";

// Public endpoint — no login required. This powers the shareable customer order form.
export async function POST(request) {
  try {
    const b = await request.json();

    // honeypot: real customers never fill this hidden field
    if (b.website) return NextResponse.json({ ok: true });

    const products = Array.isArray(b.products) ? b.products.map(String).filter(Boolean) : [];

    if (!b.customer_name || !b.delivery_date || products.length === 0) {
      return NextResponse.json(
        { error: "Please fill in your name, select at least one product, and the date." },
        { status: 400 }
      );
    }
    if (!String(b.quantity || "").trim()) {
      return NextResponse.json({ error: "Please tell us the quantity you need." }, { status: 400 });
    }
    if (!String(b.preferred_contact || "").trim()) {
      return NextResponse.json({ error: "Please let us know the best way to reach you." }, { status: 400 });
    }
    if (!b.phone && !b.email) {
      return NextResponse.json(
        { error: "Please leave a phone number or email so we can reach you." },
        { status: 400 }
      );
    }
    const fulfillment = b.fulfillment_type === "pickup" ? "pickup" : "delivery";
    if (fulfillment === "delivery" && !b.address) {
      return NextResponse.json({ error: "Please provide a delivery address, or choose pickup." }, { status: 400 });
    }

    const sql = await db();

    // a real customer sends one or two requests; a script sends hundreds
    const { ip } = clientInfo(request);
    if (ip) {
      const burst = await hit(sql, `order:${ip}`, 5, 600);
      const day = await hit(sql, `order-day:${ip}`, 25, 86400);
      if (!burst.ok || !day.ok) {
        return NextResponse.json(
          { error: "We've received several requests from this connection. Please wait a few minutes, or call or email us." },
          { status: 429 },
        );
      }
    }

    // Same submission arriving twice (double-tap, flaky mobile network) → return the first result.
    // (only once the v4 columns exist — the form keeps working on the old schema too)
    const crmReady = !!globalThis.__pfSchemaReady4;
    const submissionKey = crmReady ? String(b.submission_key || "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 64) || null : null;
    if (submissionKey) {
      const [seen] = await sql`SELECT id FROM orders WHERE submission_key = ${submissionKey}`;
      if (seen) return NextResponse.json({ ok: true, id: seen.id, duplicate: true });
    }

    const addonsList = Array.isArray(b.addons) ? b.addons.map(String).filter(Boolean) : [];
    if (b.addons_other) addonsList.push(`Other: ${String(b.addons_other).trim()}`);
    const addonsStr = addonsList.join(", ").slice(0, 400);
    const productTypesStr = products.join(", ").slice(0, 300);

    // items_desc keeps showing a clean summary in the existing admin order list
    const summary = [productTypesStr, `Qty: ${String(b.quantity).trim()}`].filter(Boolean).join(" · ");
    const detail = String(b.items_desc || "").trim();
    const itemsDesc = [summary, detail].filter(Boolean).join(" — ").slice(0, 500);

    const budget = b.budget ? `Budget: ${String(b.budget).trim()}` : "";
    const notes = [
      String(b.notes || "").trim(),
      addonsStr ? `Add-ons: ${addonsStr}` : "",
      budget,
      `Preferred contact: ${String(b.preferred_contact).trim()}`,
      b.marketing_optin ? "Opted in to marketing emails" : "",
    ].filter(Boolean).join(" · ").slice(0, 500);

    // Match or create a customer record so webform orders show up in the CRM.
    const customerId = await findOrCreateCustomer(sql, {
      name: b.customer_name, phone: b.phone, email: b.email,
    });

    const rows = crmReady ? await sql`
      INSERT INTO orders (customer_id, customer_name, phone, email, order_type, items_desc,
                          delivery_date, delivery_time, address, payment_status, total, notes,
                          fulfillment_type, occasion, source, status,
                          product_types, quantity, addons, preferred_contact, marketing_optin, submission_key)
      VALUES (${customerId},
              ${String(b.customer_name).trim().slice(0, 120)},
              ${String(b.phone || "").trim().slice(0, 40)},
              ${String(b.email || "").trim().slice(0, 120)},
              ${"retail"},
              ${itemsDesc},
              ${b.delivery_date},
              ${String(b.delivery_time || "").slice(0, 20)},
              ${fulfillment === "delivery" ? String(b.address || "").trim().slice(0, 300) : ""},
              ${"unpaid"}, ${0},
              ${notes},
              ${fulfillment},
              ${String(b.occasion || "").trim().slice(0, 60)},
              ${"webform"}, ${"pending"},
              ${productTypesStr}, ${String(b.quantity).trim().slice(0, 60)},
              ${addonsStr}, ${String(b.preferred_contact).trim().slice(0, 60)},
              ${b.marketing_optin === true}, ${submissionKey})
      ON CONFLICT (submission_key) WHERE submission_key IS NOT NULL DO NOTHING
      RETURNING id`
      : await sql`
      INSERT INTO orders (customer_id, customer_name, phone, email, order_type, items_desc,
                          delivery_date, delivery_time, address, payment_status, total, notes,
                          fulfillment_type, occasion, source, status,
                          product_types, quantity, addons, preferred_contact, marketing_optin)
      VALUES (${customerId},
              ${String(b.customer_name).trim().slice(0, 120)},
              ${String(b.phone || "").trim().slice(0, 40)},
              ${String(b.email || "").trim().slice(0, 120)},
              ${"retail"},
              ${itemsDesc},
              ${b.delivery_date},
              ${String(b.delivery_time || "").slice(0, 20)},
              ${fulfillment === "delivery" ? String(b.address || "").trim().slice(0, 300) : ""},
              ${"unpaid"}, ${0},
              ${notes},
              ${fulfillment},
              ${String(b.occasion || "").trim().slice(0, 60)},
              ${"webform"}, ${"pending"},
              ${productTypesStr}, ${String(b.quantity).trim().slice(0, 60)},
              ${addonsStr}, ${String(b.preferred_contact).trim().slice(0, 60)},
              ${b.marketing_optin === true})
      RETURNING id`;
    if (!rows[0]) {
      const [seen] = await sql`SELECT id FROM orders WHERE submission_key = ${submissionKey}`;
      return NextResponse.json({ ok: true, id: seen?.id, duplicate: true });
    }
    await logActivity(sql, null, "created", "order", rows[0].id,
      `web form inquiry #${rows[0].id} — ${String(b.customer_name).trim().slice(0, 120)}`,
      b.marketing_optin === true ? { marketing_consent: "order form checkbox", wording: "order-form-2026-12" } : {});

    // The inquiry also becomes a B2C lead + deal in the sales pipeline (linked to
    // this same order, so nothing is entered twice). A CRM hiccup must never
    // lose the customer's order, so it is isolated.
    if (crmReady) try {
      const crm = await getCrmSettings(sql);
      await leadFromWebOrder(sql, crm, rows[0].id, b);
    } catch (e) {
      console.error("web inquiry → CRM lead failed (order kept)", e);
    }
    // "We got your request" — one a day per address, so the form can't be used to flood an inbox
    const email = String(b.email || "").trim().toLowerCase();
    if (validEmail(email)) {
      await queueAndSend(sql, {
        kind: "inquiry", to: email, toName: String(b.customer_name).trim().slice(0, 120), customerId,
        orderId: rows[0].id, dedupeKey: `inquiry:${email}:${todayISO()}`,
      }, { origin: new URL(request.url).origin });
    }
    return NextResponse.json({ ok: true, id: rows[0].id });
  } catch (err) {
    console.error("public order error", err);
    return NextResponse.json({ error: "Something went wrong. Please try again or call us." }, { status: 500 });
  }
}
