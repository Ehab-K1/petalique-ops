import Nav from "@/components/Nav";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db, getBusiness } from "@/lib/db";
import { APP_PERMS, getAppPerms } from "@/lib/app-perms";
import { DATASETS, datasetCounts } from "@/lib/backup";
import { loadHealth, mb } from "@/lib/health";
import { timeAgo, stamp } from "@/lib/when";
import BusinessSettings from "@/components/admin/BusinessSettings";
import RolesSettings from "@/components/admin/RolesSettings";
import BrandSettings from "@/components/admin/BrandSettings";
import CatalogSettings from "@/components/admin/CatalogSettings";
import DataSettings from "@/components/admin/DataSettings";
import SystemSettings from "@/components/admin/SystemSettings";
import TrashSettings from "@/components/admin/TrashSettings";
import SecuritySettings from "@/components/admin/SecuritySettings";
import PrivacySettings from "@/components/admin/PrivacySettings";
import PaymentsSettings from "@/components/admin/PaymentsSettings";
import ShopifySettings from "@/components/admin/ShopifySettings";
import EmailsSettings from "@/components/admin/EmailsSettings";
import LimitsSettings from "@/components/admin/LimitsSettings";
import { getLimits, upcomingLimits } from "@/lib/capacity.js";
import { getEmails, emailReadiness } from "@/lib/email/outbox.js";
import { getShopify, shopifyConfig } from "@/lib/shopify/sync.js";
import { getPayments } from "@/lib/payments/config.js";
import { stripeConfig } from "@/lib/payments/stripe.js";
import { headers } from "next/headers";
import { getSecurity } from "@/lib/security/policy.js";
import { getPrivacy } from "@/lib/privacy";
import { todayISO, isoDate, zonedStart } from "@/lib/dates";
import { BRAND } from "@/lib/brand";

export const dynamic = "force-dynamic";

const TABS = [
  ["business", "Business", "Your details on invoices, quotes and the order form."],
  ["roles", "Roles & permissions", "What managers and staff can see and do. Admins can always do everything."],
  ["security", "Security", "How people sign in: two-step codes, how long sign-ins last, and what's protected automatically."],
  ["privacy", "Privacy", "Your privacy notice, how long information is kept, and the record of any privacy incidents."],
  ["payments", "Payments", "Clients sign quotes and pay deposits and balances by card from their link."],
  ["emails", "Emails", "What the app emails clients, from your own address, in your words."],
  ["limits", "Limits", "How much you take on in a day, a weekend, a week or a month."],
  ["store", "Online store", "Orders from your Shopify store land on the board by themselves."],
  ["brand", "Brand", "The sign-in page and the names this copy of the app carries."],
  ["catalog", "Catalog", "Products and add-ons on the public order form."],
  ["data", "Data & backup", "Take everything with you, any time, as spreadsheets."],
  ["system", "System", "Whether everything the app depends on is in place and working."],
  ["trash", "Trash", "Anything deleted, ready to restore."],
];

const plain = (x) => JSON.parse(JSON.stringify(x));

/* the address other services call back on: APP_URL when set, else the one in the browser */
async function baseUrl() {
  if (/^https?:\/\//.test(process.env.APP_URL || "")) return String(process.env.APP_URL).replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "";
  const proto = h.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function SettingsPage({ searchParams }) {
  const user = await requireUser();
  if (user.role !== "admin") redirect("/");
  const sql = await db();
  const sp = (await searchParams) || {};
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab : "business";
  const business = await getBusiness(sql);

  let body = null;
  if (tab === "business") {
    body = <BusinessSettings business={plain(business)} />;
  } else if (tab === "roles") {
    const [perms, users] = await Promise.all([
      getAppPerms(sql),
      sql`SELECT name, role FROM users WHERE COALESCE(active, true) ORDER BY name`,
    ]);
    const holders = { admin: [], manager: [], staff: [] };
    for (const u of users) (holders[u.role] || holders.staff).push(u.name);
    body = <RolesSettings perms={perms} defs={APP_PERMS} holders={holders} />;
  } else if (tab === "security") {
    const [policy, people] = await Promise.all([
      getSecurity(sql),
      sql`SELECT id, name, role, COALESCE(active, true) AS active, (totp_enabled_at IS NOT NULL) AS has2fa
          FROM users ORDER BY COALESCE(active, true) DESC, name`,
    ]);
    body = <SecuritySettings policy={policy} people={plain(people)} />;
  } else if (tab === "privacy") {
    const [privacy, incidents] = await Promise.all([
      getPrivacy(sql),
      sql`SELECT * FROM privacy_incidents ORDER BY discovered_on DESC, id DESC`,
    ]);
    const dayFields = ["discovered_on", "reported_on", "notified_on"];
    body = (
      <PrivacySettings
        privacy={privacy}
        businessEmail={business.email || ""}
        incidents={plain(incidents.map((i) => ({ ...i, ...Object.fromEntries(dayFields.map((k) => [k, i[k] ? isoDate(i[k]) : ""])) })))}
        today={todayISO()}
      />
    );
  } else if (tab === "payments") {
    const settings = await getPayments(sql);
    const cfg = stripeConfig();
    const base = await baseUrl();
    let lastEvent = null;
    try {
      const [ev] = await sql`SELECT received_at, error, processed_at FROM webhook_events WHERE id NOT LIKE 'shopify:%' ORDER BY received_at DESC LIMIT 1`;
      if (ev) lastEvent = { when: timeAgo(ev.received_at), error: ev.processed_at ? "" : String(ev.error || "").slice(0, 120) };
    } catch { /* table arrives with v7 */ }
    body = (
      <PaymentsSettings
        settings={settings}
        stripe={{ mode: cfg.mode, ready: cfg.ready, hasWebhookSecret: cfg.hasWebhookSecret }}
        webhookUrl={`${base}/api/webhooks/stripe`}
        lastEvent={lastEvent}
      />
    );
  } else if (tab === "limits") {
    body = <LimitsSettings limits={await getLimits(sql)} upcoming={plain(await upcomingLimits(sql, 42))} />;
  } else if (tab === "emails") {
    const settings = await getEmails(sql);
    let recent = [];
    let sentToday = 0;
    try {
      recent = await sql`SELECT e.id, e.kind, e.to_email, e.status, e.error, e.sent_at, e.send_after, e.created_at, e.order_id,
          (e.payload ? 'test') AS test, i.number AS doc_number, i.token AS doc_token
        FROM email_outbox e LEFT JOIN invoices i ON i.id = e.invoice_id AND i.deleted_at IS NULL
        ORDER BY e.id DESC LIMIT 25`;
      const [c] = await sql`SELECT COUNT(*)::int AS n FROM email_outbox WHERE status = 'sent' AND sent_at >= ${zonedStart(todayISO())}`;
      sentToday = c?.n || 0;
    } catch { /* table arrives with v8 */ }
    const [me] = await sql`SELECT email FROM users WHERE id = ${user.id}`;
    body = (
      <EmailsSettings
        settings={settings}
        ready={emailReadiness(settings)}
        business={plain({ name: business.name, email: business.email, phone: business.phone, address: business.address })}
        base={await baseUrl()}
        recent={plain(recent)}
        sentToday={sentToday}
        me={me?.email || ""}
      />
    );
  } else if (tab === "store") {
    const settings = await getShopify(sql);
    let lastEvent = null;
    let counts = { orders: 0 };
    try {
      const [ev] = await sql`SELECT received_at, error, processed_at FROM webhook_events WHERE id LIKE 'shopify:%' ORDER BY received_at DESC LIMIT 1`;
      if (ev) lastEvent = { when: timeAgo(ev.received_at), error: ev.processed_at ? "" : String(ev.error || "").slice(0, 120) };
      const [c] = await sql`SELECT COUNT(*)::int AS n FROM orders WHERE source = 'shopify' AND deleted_at IS NULL`;
      counts = { orders: c?.n || 0 };
    } catch { /* tables arrive with v7 and v8 */ }
    body = (
      <ShopifySettings
        settings={settings}
        connection={{ hasSecret: shopifyConfig().hasSecret }}
        webhookUrl={`${await baseUrl()}/api/webhooks/shopify`}
        lastEvent={lastEvent}
        counts={counts}
      />
    );
  } else if (tab === "brand") {
    const rows = await sql`SELECT id, token, created_at, created_by_name FROM media
      WHERE entity = 'brand' AND kind = 'signin' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1`;
    const p = rows[0];
    const color = /^#[0-9a-fA-F]{6}$/.test(String(process.env.NEXT_PUBLIC_BRAND_COLOR || "").trim())
      ? String(process.env.NEXT_PUBLIC_BRAND_COLOR).trim() : "#7a1e2a";
    body = (
      <BrandSettings
        photo={p?.token ? { id: p.id, token: p.token, added: timeAgo(p.created_at), by: p.created_by_name || "" } : null}
        envImage={BRAND.image}
        color={color}
      />
    );
  } else if (tab === "catalog") {
    const catalog = await sql`SELECT * FROM catalog_items ORDER BY kind ASC, sort ASC, id ASC`;
    body = <CatalogSettings catalog={plain(catalog)} />;
  } else if (tab === "data") {
    const [counts, last, photos] = await Promise.all([
      datasetCounts(sql),
      sql`SELECT user_name, created_at FROM activity WHERE entity = 'backup' AND action = 'exported'
          AND summary LIKE 'downloaded a full backup%' ORDER BY created_at DESC LIMIT 1`,
      sql`SELECT COUNT(*)::int AS n, COALESCE(SUM(bytes), 0)::float8 AS bytes FROM media WHERE deleted_at IS NULL`,
    ]);
    body = (
      <DataSettings
        datasets={DATASETS.map(([k, label, desc]) => [k, label, desc])}
        counts={counts}
        lastBackup={last[0] ? { who: last[0].user_name, when: timeAgo(last[0].created_at), full: stamp(last[0].created_at) } : null}
        photos={{ count: photos[0]?.n || 0, size: mb(photos[0]?.bytes) }}
      />
    );
  } else if (tab === "system") {
    body = <SystemSettings health={plain(await loadHealth(sql, business))} />;
  } else if (tab === "trash") {
    body = <TrashSettings />;
  }

  const current = TABS.find(([k]) => k === tab);

  return (
    <>
      <Nav user={user} />
      <div className="page admin-page settings-page">
        <div className="page-head">
          <div>
            <div className="page-title">Settings</div>
            <div className="page-sub">{current[2]}</div>
          </div>
        </div>
        <nav className="subnav" aria-label="Settings">
          {TABS.map(([k, label]) => (
            <Link key={k} href={`/settings?tab=${k}`} className={k === tab ? "on" : ""} aria-current={k === tab ? "page" : undefined}>
              {label}
            </Link>
          ))}
        </nav>
        {body}
      </div>
    </>
  );
}
