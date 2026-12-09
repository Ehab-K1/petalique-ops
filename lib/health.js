/*
 * Settings → System: is everything the app depends on in place and working?
 * Each check is { key, tone: ok | warn | bad | info, title, detail, action? }.
 * Reads only; nothing here changes data.
 */
import bcrypt from "bcryptjs";
import { CRM_SCHEMA_VERSION } from "./crm-schema";
import { V5_SCHEMA_VERSION } from "./v5-schema";
import { V6_SCHEMA_VERSION } from "./v6-schema";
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
    sql`SELECT key, value, updated_at FROM settings WHERE key IN ('crm_schema', 'v5_schema', 'v6_schema', 'housekeeping_last')`,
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
  const current = crmV >= CRM_SCHEMA_VERSION && v5V >= V5_SCHEMA_VERSION && v6V >= V6_SCHEMA_VERSION;
  checks.push({
    key: "schema",
    tone: current ? "ok" : "warn",
    title: "Data structure",
    detail: current
      ? "Up to date: studio, Sales CRM, photos, sign-in security and privacy records."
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
