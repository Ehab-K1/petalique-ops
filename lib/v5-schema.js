/*
 * v5 — photos, sign-in security, HST on expenses, fulfilment timestamps.
 * Additive only, guarded by a version flag and an advisory lock (same pattern
 * as the v4 CRM migration), so concurrent cold starts can't race it.
 */
export const V5_SCHEMA_VERSION = 1;

export async function runV5Migrations(sql) {
  const cur = await sql`SELECT value FROM settings WHERE key = 'v5_schema'`;
  if (Number(cur[0]?.value?.v || 0) >= V5_SCHEMA_VERSION) return;
  await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(424243)`,
    // photos: stored as base64 text (resized in the browser first), served through
    // signed-in routes; `token` makes one shareable without a login (delivery photos)
    sql`CREATE TABLE IF NOT EXISTS media (
      id SERIAL PRIMARY KEY,
      entity TEXT NOT NULL,
      entity_id INTEGER,
      kind TEXT NOT NULL DEFAULT 'photo',
      caption TEXT DEFAULT '',
      mime TEXT NOT NULL DEFAULT 'image/jpeg',
      width INTEGER,
      height INTEGER,
      bytes INTEGER NOT NULL DEFAULT 0,
      data TEXT NOT NULL,
      thumb TEXT,
      token TEXT,
      on_document BOOLEAN NOT NULL DEFAULT false,
      created_by INTEGER,
      created_by_name TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`,
    sql`CREATE INDEX IF NOT EXISTS idx_media_entity ON media (entity, entity_id) WHERE deleted_at IS NULL`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_media_token ON media (token) WHERE token IS NOT NULL`,
    // team & sign-in security
    sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true`,
    sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS session_epoch INTEGER NOT NULL DEFAULT 0`,
    sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS commission_pct NUMERIC NOT NULL DEFAULT 0`,
    sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ`,
    sql`CREATE TABLE IF NOT EXISTS auth_events (
      id SERIAL PRIMARY KEY,
      user_id INTEGER,
      email TEXT DEFAULT '',
      ok BOOLEAN NOT NULL DEFAULT false,
      reason TEXT DEFAULT '',
      ip TEXT DEFAULT '',
      user_agent TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT now()
    )`,
    sql`CREATE INDEX IF NOT EXISTS idx_auth_events_email ON auth_events (email, created_at DESC)`,
    sql`CREATE INDEX IF NOT EXISTS idx_auth_events_created ON auth_events (created_at DESC)`,
    // money & operations reporting
    sql`ALTER TABLE expenses ADD COLUMN IF NOT EXISTS tax_amount NUMERIC`,
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS fulfilled_at TIMESTAMPTZ`,
    sql`UPDATE orders SET fulfilled_at = COALESCE(updated_at, created_at)
        WHERE fulfilled_at IS NULL AND status IN ('delivered','picked_up')`,
    sql`CREATE INDEX IF NOT EXISTS idx_activity_created ON activity (created_at DESC)`,
    // live sync for photos, when the v4 trigger function exists
    sql`DO $do$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pf_touch') THEN
        EXECUTE 'CREATE OR REPLACE TRIGGER pf_touch_media AFTER INSERT OR UPDATE OR DELETE ON media FOR EACH STATEMENT EXECUTE FUNCTION pf_touch()';
      END IF;
    END $do$`,
    sql`INSERT INTO settings (key, value, updated_at) VALUES ('v5_schema', ${JSON.stringify({ v: V5_SCHEMA_VERSION })}, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
  ]);
}
