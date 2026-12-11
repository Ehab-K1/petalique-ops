import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db, getBusiness } from "@/lib/db";
import InvoicesClient from "@/components/InvoicesClient";
import { todayISO } from "@/lib/dates";
import { getEmails, emailReadiness } from "@/lib/email/outbox.js";
import { getRentalItems } from "@/lib/capacity.js";

export const dynamic = "force-dynamic";

export default async function InvoicesPage({ searchParams }) {
  const user = await requireUser();
  const sql = await db();
  const __today = todayISO(); // studio-local date (the database clock is UTC)
  const sp = await searchParams;

  // Quote from a sales deal: pre-fill customer, products and dates from the CRM.
  let prefill = null;
  const oppId = parseInt(sp?.opportunity || "", 10);
  if (Number.isFinite(oppId)) {
    const [o] = await sql`SELECT o.*, c.name AS c_name, c.email AS c_email, c.phone AS c_phone,
        a.name AS a_name, a.address AS a_address, a.city AS a_city, a.email AS a_email, a.phone AS a_phone,
        cu.name AS cu_name, cu.email AS cu_email, cu.phone AS cu_phone
      FROM opportunities o LEFT JOIN contacts c ON c.id = o.contact_id LEFT JOIN accounts a ON a.id = o.account_id
      LEFT JOIN customers cu ON cu.id = o.customer_id WHERE o.id = ${oppId} AND o.deleted_at IS NULL`;
    if (o) {
      const agreed = o.account_id
        ? await sql`SELECT product, unit_price FROM pricing_agreements WHERE account_id = ${o.account_id} AND deleted_at IS NULL
                     AND (valid_to IS NULL OR valid_to >= ${__today}::date) ORDER BY product`
        : [];
      const req = new Date(); req.setDate(req.getDate() + 14);
      const reqDate = o.required_date ? new Date(o.required_date) : null;
      prefill = {
        opportunity_id: o.id,
        customer_id: o.customer_id || "",
        customer_name: o.pipeline === "b2b" ? (o.a_name || o.c_name || "") : (o.cu_name || o.c_name || ""),
        customer_email: o.c_email || o.cu_email || o.a_email || "",
        customer_phone: o.c_phone || o.cu_phone || o.a_phone || "",
        customer_address: [o.a_address, o.a_city].filter(Boolean).join(", "),
        event_date: reqDate ? reqDate.toLocaleDateString("en-CA", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }) : "",
        valid_until: req.toISOString().slice(0, 10),
        deposit_pct: o.pipeline === "b2c" ? 50 : "",
        // B2B accounts with agreed prices get those lines; otherwise one line from the deal
        items: agreed.length
          ? agreed.map((a) => ({ section: "", name: a.product, detail: "Agreed account price", qty: 1, price: Number(a.unit_price) }))
          : [{ section: "", name: o.product_requested || o.title || "Floral arrangement", detail: o.occasion || "", qty: 1, price: Number(o.value) || "" }],
      };
    }
  }

  // v7 adds who signed online and what was paid by card through the link
  const invoices = globalThis.__pfSchemaReady7
    ? await sql`
    SELECT i.*, COALESCE(pp.paid, 0)::numeric AS paid,
           sg.signer_name AS signed_by, sg.signed_at, COALESCE(cs.card_cents, 0)::int AS card_cents
    FROM invoices i
    LEFT JOIN (
      SELECT invoice_id, SUM(amount) AS paid FROM payments
      WHERE deleted_at IS NULL AND invoice_id IS NOT NULL GROUP BY invoice_id
    ) pp ON pp.invoice_id = i.id
    LEFT JOIN LATERAL (
      SELECT signer_name, signed_at FROM quote_signatures s
      WHERE s.invoice_id = i.id AND s.erased_at IS NULL ORDER BY s.signed_at DESC LIMIT 1
    ) sg ON true
    LEFT JOIN (
      SELECT invoice_id, SUM(amount_cents) AS card_cents FROM checkout_sessions WHERE status = 'paid' GROUP BY invoice_id
    ) cs ON cs.invoice_id = i.id
    WHERE i.deleted_at IS NULL
    ORDER BY i.created_at DESC
    LIMIT 300`
    : await sql`
    SELECT i.*, COALESCE(pp.paid, 0)::numeric AS paid
    FROM invoices i
    LEFT JOIN (
      SELECT invoice_id, SUM(amount) AS paid FROM payments
      WHERE deleted_at IS NULL AND invoice_id IS NOT NULL GROUP BY invoice_id
    ) pp ON pp.invoice_id = i.id
    WHERE i.deleted_at IS NULL
    ORDER BY i.created_at DESC
    LIMIT 300`;

  const customers = await sql`SELECT id, name, phone, email FROM customers WHERE deleted_at IS NULL ORDER BY name ASC`;
  const orders = await sql`
    SELECT id, customer_id, customer_name, delivery_date, total, items_desc FROM orders
    WHERE status <> 'cancelled' AND deleted_at IS NULL
    ORDER BY delivery_date DESC LIMIT 200`;
  const business = await getBusiness(sql);

  // v8: the last email about each document, and whether emails can go out at all
  let emailReady = false;
  if (globalThis.__pfSchemaReady8) {
    try {
      emailReady = emailReadiness(await getEmails(sql)).ready;
      const ids = invoices.map((i) => i.id);
      const last = ids.length ? await sql`SELECT DISTINCT ON (invoice_id) invoice_id, kind, status, error, sent_at
        FROM email_outbox WHERE invoice_id = ANY(${ids}::int[]) AND NOT (payload ? 'test')
        ORDER BY invoice_id, id DESC` : [];
      const byId = new Map(last.map((r) => [r.invoice_id, r]));
      for (const inv of invoices) {
        const e = byId.get(inv.id);
        if (e) inv.last_email = { kind: e.kind, status: e.status === "sending" ? "queued" : e.status, error: e.error, sent_at: e.sent_at };
      }
    } catch (err) {
      console.error("document emails", err);
    }
  }

  const plain = (rows) => JSON.parse(JSON.stringify(rows));

  return (
    <>
      <Nav user={user} />
      <div className="page">
        <div className="page-title">Invoices &amp; quotations</div>
        <div className="page-sub">
          Share as a link or PDF. Payments update the invoice, its order and the dashboard together.
        </div>
        <InvoicesClient
          canDelete={user.perms?.["records.delete"] !== false}
          prefill={prefill ? JSON.parse(JSON.stringify(prefill)) : null}
          invoices={plain(invoices)}
          customers={plain(customers)}
          orders={plain(orders)}
          defaultTax={Number(business.tax_rate) || 0}
          termsDays={Number(business.payment_terms_days) || 0}
          quoteDays={Number(business.quote_valid_days) || 0}
          emailReady={emailReady}
          rentals={plain((await getRentalItems(sql)).map((r) => ({ id: r.id, name: r.name, quantity: r.quantity, price: r.price === null ? null : Number(r.price) })))}
        />
      </div>
    </>
  );
}
