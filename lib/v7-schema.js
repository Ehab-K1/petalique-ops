/*
 * v7 — clients sign quotes and pay deposits or balances online. Additive only,
 * guarded by a version flag and an advisory lock like v4–v6.
 */
export const V7_SCHEMA_VERSION = 1;

export async function runV7Migrations(sql) {
  const cur = await sql`SELECT value FROM settings WHERE key = 'v7_schema'`;
  if (Number(cur[0]?.value?.v || 0) >= V7_SCHEMA_VERSION) return;
  await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(424245)`,
    // One row per signing. Never edited: a changed quote is signed again, as a new row.
    // Erasing a customer blanks the name, IP and browser but keeps the time and fingerprint.
    sql`CREATE TABLE IF NOT EXISTS quote_signatures (
      id SERIAL PRIMARY KEY,
      invoice_id INTEGER NOT NULL,
      signer_name TEXT NOT NULL,
      signer_ip TEXT DEFAULT '',
      signer_ua TEXT DEFAULT '',
      sent_to TEXT DEFAULT '',
      content_hash TEXT NOT NULL,
      terms_text TEXT DEFAULT '',
      terms_hash TEXT DEFAULT '',
      total NUMERIC NOT NULL DEFAULT 0,
      deposit NUMERIC NOT NULL DEFAULT 0,
      signed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      erased_at TIMESTAMPTZ
    )`,
    sql`CREATE INDEX IF NOT EXISTS idx_quote_signatures_invoice ON quote_signatures (invoice_id, signed_at DESC)`,
    // Every card checkout the app opens, so a payment is only ever matched to what the app asked for.
    sql`CREATE TABLE IF NOT EXISTS checkout_sessions (
      id TEXT PRIMARY KEY,
      invoice_id INTEGER NOT NULL,
      purpose TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'cad',
      status TEXT NOT NULL DEFAULT 'open',
      livemode BOOLEAN NOT NULL DEFAULT false,
      url TEXT DEFAULT '',
      payment_intent TEXT DEFAULT '',
      signature_id INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ
    )`,
    sql`CREATE INDEX IF NOT EXISTS idx_checkout_sessions_invoice ON checkout_sessions (invoice_id, created_at DESC)`,
    // Stripe's notifications, so each is handled once however often it arrives
    sql`CREATE TABLE IF NOT EXISTS webhook_events (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      livemode BOOLEAN NOT NULL DEFAULT false,
      received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      processed_at TIMESTAMPTZ,
      error TEXT DEFAULT ''
    )`,
    // a card payment is recorded once, keyed on the processor's own reference
    sql`ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT ''`,
    sql`ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider_ref TEXT NOT NULL DEFAULT ''`,
    sql`ALTER TABLE payments ADD COLUMN IF NOT EXISTS livemode BOOLEAN NOT NULL DEFAULT true`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_provider_ref ON payments (provider, provider_ref) WHERE provider_ref <> ''`,
    // "Ask for changes" from the quote link
    sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS change_request TEXT NOT NULL DEFAULT ''`,
    sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS change_request_at TIMESTAMPTZ`,
    // online signing and card payments start switched off; the owner turns them on in Settings → Payments
    sql`INSERT INTO settings (key, value, updated_at) VALUES ('payments', ${JSON.stringify({ signing: false, cards: false, terms: "", termsUpdatedOn: "" })}, now())
        ON CONFLICT (key) DO NOTHING`,
    sql`INSERT INTO settings (key, value, updated_at) VALUES ('v7_schema', ${JSON.stringify({ v: V7_SCHEMA_VERSION })}, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
  ]);
}
