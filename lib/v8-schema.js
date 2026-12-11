/*
 * v8 — online store orders, client emails, courier runs, rentals and date limits,
 * recipes with landed stem cost. Additive only, guarded by a version flag and an
 * advisory lock like v4–v7, so a deploy never changes or drops what's there.
 */
export const V8_SCHEMA_VERSION = 2;

export async function runV8Migrations(sql) {
  const cur = await sql`SELECT value FROM settings WHERE key = 'v8_schema'`;
  if (Number(cur[0]?.value?.v || 0) >= V8_SCHEMA_VERSION) return;
  await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(424246)`,

    /* ---- orders: gift details and where an order came from ---- */
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS recipient_name TEXT NOT NULL DEFAULT ''`,
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS recipient_phone TEXT NOT NULL DEFAULT ''`,
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS card_message TEXT NOT NULL DEFAULT ''`,
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS event_date DATE`,
    // "shopify:<order id>" for an order from the online store; one app order per store order
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS external_ref TEXT`,
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS external_name TEXT NOT NULL DEFAULT ''`,
    // what the store last sent, so a later store edit only overwrites fields the team hasn't changed
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS ext_data JSONB NOT NULL DEFAULT '{}'`,
    // structured lines (product, size, qty, price) from the store or a quote: recipes read these
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS lines JSONB NOT NULL DEFAULT '[]'`,
    // why someone should look at this order before it goes out (empty = nothing to check)
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS needs_check TEXT NOT NULL DEFAULT ''`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_external_ref ON orders (external_ref) WHERE external_ref IS NOT NULL`,

    /* ---- every email the app sends, once ---- */
    sql`CREATE TABLE IF NOT EXISTS email_outbox (
      id SERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      dedupe_key TEXT,
      to_email TEXT NOT NULL DEFAULT '',
      to_name TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'queued',
      error TEXT NOT NULL DEFAULT '',
      provider_id TEXT NOT NULL DEFAULT '',
      customer_id INTEGER,
      order_id INTEGER,
      invoice_id INTEGER,
      payload JSONB NOT NULL DEFAULT '{}',
      attempts INTEGER NOT NULL DEFAULT 0,
      send_after TIMESTAMPTZ NOT NULL DEFAULT now(),
      sent_at TIMESTAMPTZ,
      created_by INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_email_outbox_dedupe ON email_outbox (dedupe_key) WHERE dedupe_key IS NOT NULL`,
    sql`CREATE INDEX IF NOT EXISTS idx_email_outbox_due ON email_outbox (status, send_after)`,
    sql`CREATE INDEX IF NOT EXISTS idx_email_outbox_customer ON email_outbox (customer_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_email_outbox_invoice ON email_outbox (invoice_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_email_outbox_order ON email_outbox (order_id)`,
    // when a send claimed the row, so a send that was cut off can be tried again (v8.2)
    sql`ALTER TABLE email_outbox ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ`,

    /* ---- courier runs: a private link per run, a stop per order ---- */
    sql`CREATE TABLE IF NOT EXISTS delivery_runs (
      id SERIAL PRIMARY KEY,
      run_date DATE NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      courier_name TEXT NOT NULL DEFAULT '',
      courier_phone TEXT NOT NULL DEFAULT '',
      token TEXT NOT NULL,
      expires_at TIMESTAMPTZ,
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      opened_at TIMESTAMPTZ,
      deleted_at TIMESTAMPTZ
    )`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_runs_token ON delivery_runs (token)`,
    sql`CREATE INDEX IF NOT EXISTS idx_delivery_runs_date ON delivery_runs (run_date)`,
    sql`CREATE TABLE IF NOT EXISTS delivery_stops (
      id SERIAL PRIMARY KEY,
      run_id INTEGER NOT NULL,
      order_id INTEGER NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      reason TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      media_id INTEGER,
      done_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_stops_run_order ON delivery_stops (run_id, order_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_delivery_stops_order ON delivery_stops (order_id)`,

    /* ---- rentals: what the studio lends out, and when each piece is away ---- */
    sql`CREATE TABLE IF NOT EXISTS rental_items (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      days_before INTEGER NOT NULL DEFAULT 0,
      days_after INTEGER NOT NULL DEFAULT 1,
      price NUMERIC,
      notes TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT true,
      sort INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`,
    sql`CREATE TABLE IF NOT EXISTS rental_bookings (
      id SERIAL PRIMARY KEY,
      item_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      invoice_id INTEGER,
      order_id INTEGER,
      line_key TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'hold',
      note TEXT NOT NULL DEFAULT '',
      out_at TIMESTAMPTZ,
      back_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE INDEX IF NOT EXISTS idx_rental_bookings_item ON rental_bookings (item_id, start_date)`,
    sql`CREATE INDEX IF NOT EXISTS idx_rental_bookings_invoice ON rental_bookings (invoice_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_rental_bookings_order ON rental_bookings (order_id)`,

    /* ---- a private calendar link per person ---- */
    sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS calendar_token TEXT`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_calendar_token ON users (calendar_token) WHERE calendar_token IS NOT NULL`,

    /* ---- recipes, varieties and shipments: what a product really costs ---- */
    sql`CREATE TABLE IF NOT EXISTS recipes (
      id SERIAL PRIMARY KEY,
      product TEXT NOT NULL,
      variant TEXT NOT NULL DEFAULT '',
      lines JSONB NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      updated_by INTEGER,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_recipes_product_variant ON recipes (lower(product), lower(variant)) WHERE deleted_at IS NULL`,
    sql`CREATE TABLE IF NOT EXISTS stem_varieties (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      bunch_size INTEGER,
      supplier TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_stem_varieties_name ON stem_varieties (lower(name))`,
    sql`CREATE TABLE IF NOT EXISTS shipments (
      id SERIAL PRIMARY KEY,
      received_date DATE NOT NULL,
      supplier TEXT NOT NULL DEFAULT '',
      reference TEXT NOT NULL DEFAULT '',
      freight NUMERIC NOT NULL DEFAULT 0,
      customs NUMERIC NOT NULL DEFAULT 0,
      broker NUMERIC NOT NULL DEFAULT 0,
      other NUMERIC NOT NULL DEFAULT 0,
      spread TEXT NOT NULL DEFAULT 'stems',
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`,
    sql`ALTER TABLE inventory_batches ADD COLUMN IF NOT EXISTS shipment_id INTEGER`,
    sql`ALTER TABLE inventory_batches ADD COLUMN IF NOT EXISTS farm_unit_cost NUMERIC`,
    sql`CREATE INDEX IF NOT EXISTS idx_inventory_batches_shipment ON inventory_batches (shipment_id)`,

    sql`INSERT INTO settings (key, value, updated_at) VALUES ('v8_schema', ${JSON.stringify({ v: V8_SCHEMA_VERSION })}, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
  ]);
}
