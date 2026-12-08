import Nav from "@/components/Nav";
import { requireUser } from "@/lib/auth";
import { db, getCrmSettings } from "@/lib/db";
import { can } from "@/lib/permissions";
import { plain } from "@/lib/crm-queries";
import Pricing from "@/components/crm/Pricing";

export const dynamic = "force-dynamic";

export default async function PricingPage({ searchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const sql = await db();
  const crm = await getCrmSettings(sql);
  const oppId = parseInt(sp?.opportunity || "", 10) || null;
  const [opp] = oppId ? await sql`SELECT id, title, pipeline, value, product_requested FROM opportunities WHERE id = ${oppId}` : [null];
  const [calcs, agreements, accounts, opps, catalog, quotes, pos] = await Promise.all([
    sql`SELECT p.*, o.title AS opp_title, u.name AS by_name, q.number AS quote_number, po.po_number FROM profit_calcs p
        LEFT JOIN opportunities o ON o.id = p.opportunity_id LEFT JOIN users u ON u.id = p.created_by
        LEFT JOIN invoices q ON q.id = p.invoice_id LEFT JOIN purchase_orders po ON po.id = p.po_id
        WHERE p.deleted_at IS NULL ORDER BY p.created_at DESC LIMIT 40`,
    sql`SELECT g.*, a.name AS account_name, c.title AS contract_title FROM pricing_agreements g
        JOIN accounts a ON a.id = g.account_id LEFT JOIN contracts c ON c.id = g.contract_id
        WHERE g.deleted_at IS NULL ORDER BY a.name, g.product`,
    sql`SELECT id, name FROM accounts WHERE deleted_at IS NULL ORDER BY name`,
    sql`SELECT id, title FROM opportunities WHERE deleted_at IS NULL AND status IN ('open','nurture') ORDER BY updated_at DESC LIMIT 200`,
    sql`SELECT name, price FROM catalog_items WHERE active AND kind = 'product' ORDER BY sort`,
    sql`SELECT id, number, customer_name FROM invoices WHERE deleted_at IS NULL AND kind = 'quote' AND status IN ('draft','sent') ORDER BY created_at DESC LIMIT 100`,
    sql`SELECT p.id, p.po_number, a.name FROM purchase_orders p JOIN accounts a ON a.id = p.account_id
        WHERE p.deleted_at IS NULL AND p.status NOT IN ('cancelled','fulfilled') ORDER BY p.fulfilment_date DESC LIMIT 100`,
  ]);
  return (
    <>
      <Nav user={user} />
      <div className="page" style={{ maxWidth: 1200 }}>
        <div className="page-title">Pricing &amp; profitability</div>
        <div className="page-sub">Price retail, event, corporate and wholesale work with eyes open: what it costs to make, what you keep, and the price that hits your target margin.</div>
        <Pricing opp={plain(opp || null)} calcs={plain(calcs)} agreements={plain(agreements)} accounts={plain(accounts)}
          opps={plain(opps)} catalog={plain(catalog)} quotes={plain(quotes)} pos={plain(pos)}
          settings={{ target: Number(crm.target_margin_pct), warn: Number(crm.margin_warning_pct) }}
          canEditPrices={can(user, "crm.pricing", crm)} />
      </div>
    </>
  );
}
