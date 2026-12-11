/*
 * Settings → System: is everything the app depends on in place and working?
 * Each check is { key, tone: ok | warn | bad | info, title, detail, action? }.
 * Reads only; nothing here changes data.
 */
import bcrypt from "bcryptjs";
import { CRM_SCHEMA_VERSION } from "./crm-schema";
import { V5_SCHEMA_VERSION } from "./v5-schema";
import { V6_SCHEMA_VERSION } from "./v6-schema";
import { V7_SCHEMA_VERSION } from "./v7-schema";
import { V8_SCHEMA_VERSION } from "./v8-schema";
import { getShopify, shopifyConfig } from "./shopify/sync.js";
import { getEmails, emailReadiness } from "./email/outbox.js";
import { getPayments } from "./payments/config.js";
import { stripeConfig } from "./payments/stripe.js";
import { getSecurity, requires2fa } from "./security/policy.js";
import { getPrivacy } from "./privacy";
import { timeAgo, stamp } from "./when";

const STARTING_PASSWORD = "PetaliqueAdmin1!";

export const mb = (bytes) => {
  const n = Number(bytes) || 0;
  if (n === 0) return "0 MB";
  if (n < 0.1 * 1024 * 1024) return "under 0.1 MB";
  if (n < 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
};

export async function loadHealth(sql, business, env = process.env) {
  const t0 = Date.now();
  const [ping] = await sql`SELECT version() AS v, pg_database_size(current_database())::float8 AS bytes`;
  const ms = Date.now() - t0;

  const [flags, photos, admins, records] = await Promise.all([
    sql`SELECT key, value, updated_at FROM settings WHERE key IN ('crm_schema', 'v5_schema', 'v6_schema', 'v7_schema', 'v8_schema', 'housekeeping_last')`,
    sql`SELECT COUNT(*)::int AS n, COALESCE(SUM(bytes), 0)::float8 AS bytes FROM media WHERE deleted_at IS NULL`,
    sql`SELECT id, name, email, role, password_hash, (totp_enabled_at IS NOT NULL) AS has2fa FROM users
        WHERE role = 'admin' AND COALESCE(active, true)`,
    sql`SELECT
        (SELECT COUNT(*) FROM orders WHERE deleted_at IS NULL)::int AS orders,
        (SELECT COUNT(*) FROM customers WHERE deleted_at IS NULL)::int AS customers,
        (SELECT COUNT(*) FROM invoices WHERE deleted_at IS NULL)::int AS invoices,
        (SELECT COUNT(*) FROM contacts WHERE deleted_at IS NULL)::int AS contacts,
        (SELECT COUNT(*) FROM activity)::int AS activity`,
  ]);
  const flag = Object.fromEntries(flags.map((f) => [f.key, f]));
  const version = (String(ping.v).match(/PostgreSQL ([\d.]+)/) || [])[1] || "";

  // admins still on the password the app was set up with
  const starting = [...new Set([STARTING_PASSWORD, env.ADMIN_PASSWORD].filter(Boolean))];
  const defaultPw = [];
  for (const a of admins) {
    for (const pw of starting) {
      try {
        if (await bcrypt.compare(pw, a.password_hash)) { defaultPw.push(a.name || a.email); break; }
      } catch { /* ignore */ }
    }
  }

  const checks = [];
  checks.push({
    key: "db",
    tone: ms < 1500 ? "ok" : "warn",
    title: "Database",
    detail: `Connected, answered in ${ms} ms${version ? `. PostgreSQL ${version}` : ""}.`,
  });

  const crmV = Number(flag.crm_schema?.value?.v || 0);
  const v5V = Number(flag.v5_schema?.value?.v || 0);
  const v6V = Number(flag.v6_schema?.value?.v || 0);
  const v7V = Number(flag.v7_schema?.value?.v || 0);
  const v8V = Number(flag.v8_schema?.value?.v || 0);
  const current = crmV >= CRM_SCHEMA_VERSION && v5V >= V5_SCHEMA_VERSION && v6V >= V6_SCHEMA_VERSION && v7V >= V7_SCHEMA_VERSION && v8V >= V8_SCHEMA_VERSION;
  checks.push({
    key: "schema",
    tone: current ? "ok" : "warn",
    title: "Data structure",
    detail: current
      ? "Up to date: studio, Sales CRM, photos, sign-in security, privacy records, online payments, store orders, emails, courier runs, rentals and recipes."
      : "An update is still being applied. Reload in a minute; if this stays, redeploy the app.",
  });

  const secret = String(env.SESSION_SECRET || "");
  checks.push({
    key: "secret",
    tone: secret.length >= 32 ? "ok" : "warn",
    title: "Sign-in key",
    detail: secret.length >= 32
      ? "Set and long enough. Sign-in cookies and two-step keys are protected with it."
      : "SESSION_SECRET is shorter than 32 characters. Set a longer random value in Vercel → Settings → Environment Variables and redeploy (everyone signs in again, and two-step sign-in is set up again).",
  });

  const [policy, privacy] = await Promise.all([getSecurity(sql), getPrivacy(sql)]);
  const no2fa = admins.filter((a) => !a.has2fa).map((a) => a.name || a.email);
  checks.push({
    key: "twostep",
    tone: no2fa.length ? (requires2fa("admin", policy) ? "warn" : "bad") : "ok",
    title: "Two-step sign-in",
    detail: no2fa.length
      ? requires2fa("admin", policy)
        ? `${no2fa.join(", ")} will be asked to set it up at the next sign-in.`
        : `${no2fa.join(", ")} can sign in with a password alone. Require two-step sign-in for admins in Security.`
      : `Every admin uses it. Required for ${{ none: "nobody", admins: "admins", managers: "admins and managers", everyone: "everyone" }[policy.require2fa]}.`,
    action: no2fa.length && !requires2fa("admin", policy) ? "security" : null,
  });

  if (env.RESET_2FA_FOR) {
    checks.push({
      key: "breakglass",
      tone: "bad",
      title: "Two-step reset switch",
      detail: "RESET_2FA_FOR is set in Vercel. Once you're signed in again, remove it and redeploy, or anyone with that password can skip the code.",
    });
  }

  checks.push({
    key: "privacy",
    tone: privacy.contactName || privacy.contactEmail ? "ok" : "warn",
    title: "Privacy notice",
    detail: privacy.contactName || privacy.contactEmail
      ? `Published at /privacy, naming ${privacy.contactName || privacy.contactEmail} as the contact.`
      : "Published at /privacy, but nobody is named as responsible for privacy yet.",
    action: privacy.contactName || privacy.contactEmail ? null : "privacy",
  });

  checks.push({
    key: "password",
    tone: defaultPw.length ? "bad" : "ok",
    title: "Owner password",
    detail: defaultPw.length
      ? `${defaultPw.join(", ")} still ${defaultPw.length === 1 ? "uses" : "use"} the password the app was set up with. Sign-in now asks for a new one; you can also change it under Your account.`
      : "No admin is using the starting password.",
  });

  const last = flag.housekeeping_last?.value;
  const lastAt = last?.at ? new Date(last.at) : null;
  const hours = lastAt ? (Date.now() - lastAt.getTime()) / 3600000 : null;
  const failedJobs = last?.result ? Object.entries(last.result).filter(([, v]) => v === "error").map(([k]) => k) : [];
  checks.push({
    key: "upkeep",
    tone: !lastAt ? "warn" : failedJobs.length || hours > 30 ? "warn" : "ok",
    title: "Daily upkeep",
    detail: !lastAt
      ? "Hasn't run yet. It runs each morning (reminders, renewals, recurring orders); you can run it now."
      : `Last ran ${timeAgo(lastAt)}${last.source === "manual" ? " (run by hand)" : last.source === "cron" ? " on schedule" : " while someone had the app open"}${failedJobs.length ? `; ${failedJobs.length} job${failedJobs.length === 1 ? "" : "s"} failed (${failedJobs.join(", ")})` : ""}.`,
    action: "upkeep",
    when: lastAt ? stamp(lastAt) : "",
  });

  checks.push({
    key: "cron",
    tone: env.CRON_SECRET ? "ok" : "warn",
    title: "Scheduler protection",
    detail: env.CRON_SECRET
      ? "CRON_SECRET is set, so only Vercel's scheduler can start the upkeep."
      : "CRON_SECRET isn't set. The upkeep link trusts any caller that says it's Vercel. Add CRON_SECRET in Vercel to lock it.",
  });

  // online signing and card payments
  const pay = await getPayments(sql);
  const stripe = stripeConfig();
  let lastEvent = null;
  try {
    [lastEvent] = await sql`SELECT received_at, processed_at, error FROM webhook_events WHERE id NOT LIKE 'shopify:%' ORDER BY received_at DESC LIMIT 1`;
  } catch { /* v7 not applied yet */ }
  const onLive = env.VERCEL_ENV === "production";
  const onPreview = env.VERCEL_ENV === "preview";
  let payCheck;
  if (!pay.cards) {
    payCheck = {
      tone: "info",
      detail: `Off.${pay.signing ? " Clients can sign quotes online; deposits are collected the usual way." : ""} ${stripe.ready ? "Stripe is connected; turn card payments on in Payments." : "Add Stripe keys in Vercel, then turn card payments on in Payments."}`.trim(),
    };
  } else if (!stripe.ready) {
    payCheck = { tone: "bad", detail: "Card payments are on, but STRIPE_SECRET_KEY is missing or not recognised. Clients can sign but can't pay." };
  } else if (!stripe.hasWebhookSecret) {
    payCheck = { tone: "bad", detail: "STRIPE_WEBHOOK_SECRET isn't set, so the app can't hear about payments made after a client closes the card page. Add it in Vercel and redeploy." };
  } else if (onLive && stripe.mode === "test") {
    payCheck = { tone: "warn", detail: "The live app is using Stripe test keys: clients can't really pay. Put the live keys in Vercel's Production environment." };
  } else if (onPreview && stripe.mode === "live") {
    payCheck = { tone: "bad", detail: "This preview uses live Stripe keys, so a test here charges a real card. Use test keys for Preview." };
  } else if (lastEvent && !lastEvent.processed_at && lastEvent.error) {
    payCheck = { tone: "warn", detail: `On (${stripe.mode === "live" ? "live" : "test mode"}). Stripe's last notification failed: ${String(lastEvent.error).slice(0, 140)}. Stripe retries by itself.` };
  } else {
    payCheck = {
      tone: "ok",
      detail: `On, ${stripe.mode === "live" ? "live" : "in test mode"}. ${lastEvent ? `Last notification from Stripe ${timeAgo(lastEvent.received_at)}.` : "No notification from Stripe yet."}`,
    };
  }
  checks.push({ key: "payments", title: "Card payments", action: payCheck.tone === "info" ? null : "payments", ...payCheck });

  // orders from the online store
  const store = await getShopify(sql);
  const shop = shopifyConfig(env);
  let lastStore = null;
  try {
    [lastStore] = await sql`SELECT received_at, processed_at, error FROM webhook_events WHERE id LIKE 'shopify:%' ORDER BY received_at DESC LIMIT 1`;
  } catch { /* v7 not applied yet */ }
  let storeCheck;
  if (!store.enabled) storeCheck = { tone: "info", detail: "Off. Store orders aren't brought in; turn it on in Online store." };
  else if (!shop.hasSecret) storeCheck = { tone: "info", detail: "Not connected. Add the three order webhooks in Shopify and put the signing key in Vercel as SHOPIFY_WEBHOOK_SECRET." };
  else if (lastStore && !lastStore.processed_at && lastStore.error) storeCheck = { tone: "warn", detail: `The store's last notification failed: ${String(lastStore.error).slice(0, 140)}. Shopify tries again for a few hours.` };
  else storeCheck = { tone: "ok", detail: lastStore ? `Connected. Last order notification ${timeAgo(lastStore.received_at)}.` : "Connected. No order from the store yet." };
  checks.push({ key: "store", title: "Online store orders", action: storeCheck.tone === "ok" ? null : "store", ...storeCheck });

  // emails to clients
  const mail = await getEmails(sql);
  const mailReady = emailReadiness(mail, env);
  let mailStats = { failed: 0, last: null };
  try {
    const [r] = await sql`SELECT COUNT(*) FILTER (WHERE status = 'failed' AND created_at > now() - interval '7 days')::int AS failed,
      MAX(sent_at) AS last FROM email_outbox`;
    mailStats = r || mailStats;
  } catch { /* table arrives with v8 */ }
  let mailCheck;
  if (!mail.enabled) mailCheck = { tone: "info", detail: mailReady.key ? "Off. Turn it on in Emails once you've sent yourself a test." : "Off. Booking, receipt and reminder emails need a Resend account: see Emails." };
  else if (!mailReady.ready) mailCheck = { tone: "bad", detail: !mailReady.key ? "On, but RESEND_API_KEY is missing in Vercel, so nothing goes out." : "On, but there's no address to send from. Add it in Emails." };
  else if (mailStats.failed > 0) mailCheck = { tone: "warn", detail: `${mailStats.failed} email${mailStats.failed === 1 ? "" : "s"} didn't go out this week. Emails shows why, with a Try again button.` };
  else mailCheck = { tone: "ok", detail: `On, from ${mail.fromAddress}. ${mailStats.last ? `Last one sent ${timeAgo(mailStats.last)}.` : "Nothing sent yet."}` };
  checks.push({ key: "emails", title: "Emails to clients", action: mailCheck.tone === "ok" ? null : "emails", ...mailCheck });

  checks.push({
    key: "scan",
    tone: env.ANTHROPIC_API_KEY ? "ok" : "info",
    title: "Business-card reading",
    detail: env.ANTHROPIC_API_KEY
      ? "On. A photo of a business card fills in a new lead."
      : "Off. Add ANTHROPIC_API_KEY in Vercel to fill in leads from a photo of a business card.",
  });

  checks.push({
    key: "hst",
    tone: business?.hst_number ? "ok" : "warn",
    title: "HST number",
    detail: business?.hst_number
      ? `${business.hst_number} prints on invoices, quotes and the HST report.`
      : "Not added yet. Invoices you send in Ontario should show it once you're registered.",
    action: business?.hst_number ? null : "business",
  });

  checks.push({
    key: "admins",
    tone: admins.length > 1 ? "ok" : "info",
    title: "Admins",
    detail: admins.length > 1
      ? `${admins.length} people can manage the team and settings.`
      : "You're the only admin. A second admin you trust means the studio is never locked out of Team and Settings.",
  });

  const deployment = {
    environment: env.VERCEL_ENV === "production" ? "Live" : env.VERCEL_ENV === "preview" ? "Preview" : "Local development",
    commit: env.VERCEL_GIT_COMMIT_SHA ? env.VERCEL_GIT_COMMIT_SHA.slice(0, 7) : "",
    branch: env.VERCEL_GIT_COMMIT_REF || "",
    message: (env.VERCEL_GIT_COMMIT_MESSAGE || "").split("\n")[0].slice(0, 90),
    region: env.VERCEL_REGION || "",
    node: process.version,
  };

  return {
    checks,
    problems: checks.filter((c) => c.tone === "bad" || c.tone === "warn").length,
    serious: checks.filter((c) => c.tone === "bad").length,
    db: { ms, version, size: mb(ping.bytes), bytes: Number(ping.bytes) },
    photos: { count: photos[0]?.n || 0, size: mb(photos[0]?.bytes) },
    records: records[0] || {},
    deployment,
  };
}
