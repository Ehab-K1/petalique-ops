import { NextResponse } from "next/server";
import { db, getBusiness, DEFAULT_BUSINESS } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { APP_PERMS, DEFAULT_APP_PERMS, getAppPerms, mergePerms } from "@/lib/app-perms";
import { getSecurity, mergeSecurity } from "@/lib/security/policy.js";
import { getPrivacy, mergePrivacy } from "@/lib/privacy";
import { todayISO } from "@/lib/dates";
import { getPayments, mergePayments } from "@/lib/payments/config.js";
import { stripeConfig } from "@/lib/payments/stripe.js";
import { getShopify, saveShopify, importShopifyOrder } from "@/lib/shopify/sync.js";
import { sampleShopifyOrder } from "@/lib/shopify/parse.js";
import { getEmails, saveEmails, queueEmail, processOutbox, emailReadiness } from "@/lib/email/outbox.js";
import { KINDS } from "@/lib/email/templates.js";
import { getLimits, saveLimits } from "@/lib/capacity.js";

const NUMERIC = new Set(["tax_rate", "deposit_pct", "payment_terms_days", "quote_valid_days"]);
const LIMITS = { tax_rate: [0, 30], deposit_pct: [0, 100], payment_terms_days: [0, 365], quote_valid_days: [0, 365] };
const FIELD_WORDS = {
  name: "business name", tagline: "tagline", email: "email", phone: "phone", address: "address",
  tax_rate: "default tax rate", deposit_pct: "quote deposit", invoice_footer: "invoice footer",
  hst_number: "HST number", payment_terms_days: "payment terms", quote_valid_days: "quote validity",
};
const ROLE_WORD = { manager: "managers", staff: "staff" };

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const sql = await db();
  const business = await getBusiness(sql);
  const payments = user.role === "admin" ? await getPayments(sql) : undefined;
  return NextResponse.json({ business, payments });
}

export async function POST(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Only an admin can change settings." }, { status: 403 });
  const b = await request.json().catch(() => ({}));
  const sql = await db();

  if (b.business) {
    const clean = {};
    for (const key of Object.keys(DEFAULT_BUSINESS)) {
      if (b.business[key] === undefined) continue;
      if (NUMERIC.has(key)) {
        const [lo, hi] = LIMITS[key];
        const v = Number(b.business[key]);
        clean[key] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v * 100) / 100)) : DEFAULT_BUSINESS[key];
      } else {
        clean[key] = String(b.business[key]).trim().slice(0, 300);
      }
    }
    if (clean.name === "") return NextResponse.json({ error: "The business name can't be empty." }, { status: 400 });
    const current = await getBusiness(sql);
    const next = { ...current, ...clean };
    const changed = Object.keys(clean).filter((k) => String(current[k] ?? "") !== String(next[k] ?? ""));
    await sql`INSERT INTO settings (key, value, updated_at) VALUES ('business', ${JSON.stringify(next)}, now())
      ON CONFLICT (key) DO UPDATE SET value = ${JSON.stringify(next)}, updated_at = now()`;
    if (changed.length) {
      await logActivity(sql, user, "updated", "settings", null,
        `changed the ${changed.map((k) => FIELD_WORDS[k] || k).join(", ")}`, { fields: changed });
    }
    return NextResponse.json({ ok: true, business: next });
  }

  // Roles & permissions: { permissions: { manager: {...}, staff: {...} } } or { permissions: "defaults" }
  if (b.permissions) {
    const current = await getAppPerms(sql);
    const next = b.permissions === "defaults" ? mergePerms(DEFAULT_APP_PERMS) : mergePerms({ ...current, ...b.permissions,
      manager: { ...current.manager, ...(b.permissions.manager || {}) },
      staff: { ...current.staff, ...(b.permissions.staff || {}) },
    });
    const words = [];
    for (const role of ["manager", "staff"]) {
      for (const [key, label] of APP_PERMS) {
        if (current[role][key] !== next[role][key]) {
          words.push(`${next[role][key] ? "gave" : "took away"} ${ROLE_WORD[role]} “${label}”`);
        }
      }
    }
    await sql`INSERT INTO settings (key, value, updated_at) VALUES ('permissions', ${JSON.stringify(next)}, now())
      ON CONFLICT (key) DO UPDATE SET value = ${JSON.stringify(next)}, updated_at = now()`;
    if (words.length) {
      await logActivity(sql, user, "updated", "settings", null,
        b.permissions === "defaults" ? `reset roles & permissions to the defaults (${words.length} change${words.length === 1 ? "" : "s"})` : words.join("; "));
    }
    return NextResponse.json({ ok: true, permissions: next });
  }

  // Security: { security: { require2fa, allowRemember } }
  if (b.security) {
    const current = await getSecurity(sql);
    const next = mergeSecurity({ ...current, ...b.security });
    await sql`INSERT INTO settings (key, value, updated_at) VALUES ('security', ${JSON.stringify(next)}, now())
      ON CONFLICT (key) DO UPDATE SET value = ${JSON.stringify(next)}, updated_at = now()`;
    const words = [];
    const WHO = { none: "nobody", admins: "admins", managers: "admins and managers", everyone: "everyone" };
    if (current.require2fa !== next.require2fa) words.push(`now requires two-step sign-in for ${WHO[next.require2fa]}`);
    if (current.allowRemember !== next.allowRemember) words.push(next.allowRemember ? "allowed “Keep me signed in”" : "turned off “Keep me signed in”");
    if (words.length) await logActivity(sql, user, "updated", "settings", null, `sign-in rules: ${words.join("; ")}`);
    return NextResponse.json({ ok: true, security: next });
  }

  // Privacy details for the public notice: { privacy: { contactName, contactEmail, storage } }
  if (b.privacy) {
    const email = String(b.privacy.contactEmail || "").trim();
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return NextResponse.json({ error: "That email address doesn't look right." }, { status: 400 });
    }
    const current = await getPrivacy(sql);
    const next = mergePrivacy({ ...current, ...b.privacy, updatedOn: todayISO() });
    await sql`INSERT INTO settings (key, value, updated_at) VALUES ('privacy', ${JSON.stringify(next)}, now())
      ON CONFLICT (key) DO UPDATE SET value = ${JSON.stringify(next)}, updated_at = now()`;
    await logActivity(sql, user, "updated", "settings", null, "updated the privacy notice details");
    return NextResponse.json({ ok: true, privacy: next });
  }

  // Online signing and card payments: { payments: { signing?, cards?, terms? } }
  if (b.payments) {
    const current = await getPayments(sql);
    const patch = {};
    if (b.payments.signing !== undefined) patch.signing = !!b.payments.signing;
    if (b.payments.cards !== undefined) patch.cards = !!b.payments.cards;
    if (b.payments.terms !== undefined) patch.terms = String(b.payments.terms || "").replace(/\r\n/g, "\n").trim();
    if (b.payments.balanceDays !== undefined) patch.balanceDays = b.payments.balanceDays;
    if (patch.cards && !stripeConfig().ready) {
      return NextResponse.json({ error: "Add STRIPE_SECRET_KEY in Vercel first, then redeploy." }, { status: 400 });
    }
    const termsChanged = patch.terms !== undefined && patch.terms !== current.terms;
    const next = mergePayments({ ...current, ...patch, termsUpdatedOn: termsChanged ? todayISO() : current.termsUpdatedOn });
    await sql`INSERT INTO settings (key, value, updated_at) VALUES ('payments', ${JSON.stringify(next)}, now())
      ON CONFLICT (key) DO UPDATE SET value = ${JSON.stringify(next)}, updated_at = now()`;
    const words = [];
    if (current.signing !== next.signing) words.push(next.signing ? "turned on online signing" : "turned off online signing");
    if (current.cards !== next.cards) words.push(next.cards ? "turned on card payments" : "turned off card payments");
    if (termsChanged) words.push("changed the booking terms");
    if (current.balanceDays !== next.balanceDays) {
      words.push(next.balanceDays === null ? "removed the balance due rule" : `set the balance due ${next.balanceDays} days before the event`);
    }
    if (words.length) await logActivity(sql, user, "updated", "settings", null, `payments: ${words.join("; ")}`);
    return NextResponse.json({ ok: true, payments: next });
  }

  // Online store: { shopify: { enabled?, pos?, dateRules?, cardField? } }
  if (b.shopify) {
    const current = await getShopify(sql);
    const patch = {};
    if (b.shopify.enabled !== undefined) patch.enabled = !!b.shopify.enabled;
    if (b.shopify.pos !== undefined) patch.pos = !!b.shopify.pos;
    if (b.shopify.cardField !== undefined) patch.cardField = String(b.shopify.cardField || "");
    if (b.shopify.dateRules && typeof b.shopify.dateRules === "object") patch.dateRules = b.shopify.dateRules;
    const next = await saveShopify(sql, { ...current, ...patch });
    const words = [];
    if (current.enabled !== next.enabled) words.push(next.enabled ? "turned on store orders" : "turned off store orders");
    if (current.pos !== next.pos) words.push(next.pos ? "turned on in-person sales" : "turned off in-person sales");
    if (JSON.stringify(current.dateRules) !== JSON.stringify(next.dateRules)) words.push("changed which day store orders go out");
    if (current.cardField !== next.cardField) words.push(`set the card field to “${next.cardField}”`);
    if (words.length) await logActivity(sql, user, "updated", "settings", null, `online store: ${words.join("; ")}`);
    return NextResponse.json({ ok: true, shopify: next });
  }

  // Client emails: { emails: { enabled?, fromName?, fromAddress?, replyTo?, reviewUrl?, dailyLimit?, reminders?, off?, templates? } }
  if (b.emails) {
    if (!globalThis.__pfSchemaReady8) return NextResponse.json({ error: "The app is still updating. Try again in a minute." }, { status: 503 });
    const current = await getEmails(sql);
    const patch = {};
    for (const k of ["enabled", "fromName", "fromAddress", "replyTo", "reviewUrl", "dailyLimit", "reminders", "off"]) {
      if (b.emails[k] !== undefined) patch[k] = b.emails[k];
    }
    if (b.emails.template && KINDS[b.emails.template.kind]) {
      const t = b.emails.template;
      const templates = { ...current.templates };
      if (t.reset) delete templates[t.kind];
      else templates[t.kind] = { subject: String(t.subject || ""), body: String(t.body || "") };
      patch.templates = templates;
    }
    const next = await saveEmails(sql, { ...current, ...patch });
    if (patch.fromAddress !== undefined && String(patch.fromAddress).trim() && !next.fromAddress) {
      return NextResponse.json({ error: "That isn't an email address.", emails: next }, { status: 400 });
    }
    if (patch.reviewUrl !== undefined && String(patch.reviewUrl).trim() && !next.reviewUrl) {
      return NextResponse.json({ error: "The review link should start with https://", emails: next }, { status: 400 });
    }
    if (next.enabled && !current.enabled && !emailReadiness(next).ready) {
      const off = await saveEmails(sql, { ...next, enabled: false });
      return NextResponse.json({ error: "Add the Resend key in Vercel and the address emails come from first.", emails: off }, { status: 400 });
    }
    const words = [];
    if (current.enabled !== next.enabled) words.push(next.enabled ? "turned on client emails" : "turned off client emails");
    if (current.fromAddress !== next.fromAddress) words.push(`set emails to come from ${next.fromAddress || "nobody"}`);
    if (JSON.stringify(current.off) !== JSON.stringify(next.off)) words.push("changed which emails go out");
    if (JSON.stringify(current.templates) !== JSON.stringify(next.templates)) words.push(`changed the wording of “${KINDS[b.emails.template?.kind]?.label || "an email"}”`);
    if (JSON.stringify(current.reminders) !== JSON.stringify(next.reminders)) words.push("changed when balance reminders go out");
    if (current.reviewUrl !== next.reviewUrl) words.push(next.reviewUrl ? "set the review link" : "removed the review link");
    if (words.length) await logActivity(sql, user, "updated", "settings", null, `emails: ${words.join("; ")}`);
    return NextResponse.json({ ok: true, emails: next });
  }

  // Date limits: { limits: [{ id?, label, counts: "items" | "events", words, period, max }] }
  if (b.limits) {
    const before = await getLimits(sql);
    const next = await saveLimits(sql, b.limits);
    if (JSON.stringify(before) !== JSON.stringify(next)) {
      await logActivity(sql, user, "updated", "settings", null, `date limits: ${next.length ? next.map((r) => `${r.label} ${r.max} a ${r.period}`).join("; ") : "none"}`);
    }
    return NextResponse.json({ ok: true, limits: next });
  }

  // A sample of one email, to the signed-in admin's own address: { emailTest: "booked" }
  if (b.emailTest) {
    if (!globalThis.__pfSchemaReady8) return NextResponse.json({ error: "The app is still updating. Try again in a minute." }, { status: 503 });
    const kind = String(b.emailTest);
    if (!KINDS[kind]) return NextResponse.json({ error: "Unknown email." }, { status: 400 });
    const settings = await getEmails(sql);
    const ready = emailReadiness(settings);
    if (!ready.key) return NextResponse.json({ error: "Add RESEND_API_KEY in Vercel first, then redeploy." }, { status: 400 });
    if (!ready.from) return NextResponse.json({ error: "Add the address emails come from first." }, { status: 400 });
    const [me] = await sql`SELECT email FROM users WHERE id = ${user.id}`;
    const id = await queueEmail(sql, {
      kind, to: me?.email, toName: user.name, payload: { test: true }, createdBy: user.id, force: true,
      dedupeKey: `test:${user.id}:${kind}:${Math.floor(Date.now() / 15000)}`,
    });
    if (!id) return NextResponse.json({ error: "Your sign-in address isn't a working email address, or a test just went out." }, { status: 400 });
    await processOutbox(sql, { ids: [id], origin: new URL(request.url).origin });
    const [row] = await sql`SELECT status, error FROM email_outbox WHERE id = ${id}`;
    if (row?.status !== "sent") return NextResponse.json({ error: `It didn't go out. ${row?.error || ""}`.trim() }, { status: 502 });
    return NextResponse.json({ ok: true, to: me.email });
  }

  // Try a failed email again: { emailRetry: id }
  if (b.emailRetry) {
    if (!globalThis.__pfSchemaReady8) return NextResponse.json({ error: "The app is still updating. Try again in a minute." }, { status: 503 });
    const id = parseInt(b.emailRetry, 10);
    const [row] = await sql`UPDATE email_outbox SET status = 'queued', attempts = 0, error = '', send_after = now()
      WHERE id = ${id} AND status IN ('failed', 'queued') RETURNING id`;
    if (!row) return NextResponse.json({ error: "That email can't be sent again." }, { status: 409 });
    const r = await processOutbox(sql, { ids: [id], origin: new URL(request.url).origin });
    const [after] = await sql`SELECT status, error FROM email_outbox WHERE id = ${id}`;
    if (after?.status !== "sent") return NextResponse.json({ error: `It didn't go out. ${after?.error || ""}`.trim(), result: r }, { status: 502 });
    return NextResponse.json({ ok: true });
  }

  // A made-up test order from the store, to see one on the board: { shopifySample: true }
  if (b.shopifySample) {
    if (!globalThis.__pfSchemaReady8) return NextResponse.json({ error: "The app is still updating. Try again in a minute." }, { status: 503 });
    const r = await importShopifyOrder(sql, sampleShopifyOrder(), { topic: "orders/create" });
    if (!r.orderId) return NextResponse.json({ error: "Couldn't add the sample order." }, { status: 500 });
    await logActivity(sql, user, "created", "order", r.orderId, `added a sample store order (#${r.orderId}) to try the online store connection`);
    return NextResponse.json({ ok: true, orderId: r.orderId });
  }

  return NextResponse.json({ ok: true });
}
