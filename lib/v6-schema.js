/*
 * v6 — sign-in security and privacy records. Additive only, guarded by a
 * version flag and an advisory lock like v4/v5.
 */
export const V6_SCHEMA_VERSION = 1;

export async function runV6Migrations(sql) {
  const cur = await sql`SELECT value FROM settings WHERE key = 'v6_schema'`;
  if (Number(cur[0]?.value?.v || 0) >= V6_SCHEMA_VERSION) return;
  await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(424244)`,
    // sessions on the server: only a hash of the browser's token is stored
    sql`CREATE TABLE IF NOT EXISTS sessions (
      id SERIAL PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      remember BOOLEAN NOT NULL DEFAULT false,
      ip TEXT DEFAULT '',
      user_agent TEXT DEFAULT '',
      revoked_at TIMESTAMPTZ,
      revoked_reason TEXT DEFAULT ''
    )`,
    sql`CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id) WHERE revoked_at IS NULL`,
    // two-step sign-in, recovery codes, temporary passwords
    sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret TEXT`,
    sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled_at TIMESTAMPTZ`,
    sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT NOT NULL DEFAULT 0`,
    sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_codes JSONB NOT NULL DEFAULT '[]'::jsonb`,
    sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false`,
    sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ`,
    // throttling
    sql`CREATE TABLE IF NOT EXISTS rate_hits (
      key TEXT NOT NULL,
      window_start TIMESTAMPTZ NOT NULL,
      n INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (key, window_start)
    )`,
    sql`CREATE INDEX IF NOT EXISTS idx_auth_events_ip ON auth_events (ip, created_at DESC)`,
    sql`CREATE INDEX IF NOT EXISTS idx_auth_events_user ON auth_events (user_id, created_at DESC)`,
    // PIPEDA: a record of every breach of security safeguards, kept at least 24 months
    sql`CREATE TABLE IF NOT EXISTS privacy_incidents (
      id SERIAL PRIMARY KEY,
      discovered_on DATE NOT NULL,
      occurred TEXT DEFAULT '',
      summary TEXT NOT NULL,
      information TEXT DEFAULT '',
      people_affected INTEGER,
      risk TEXT NOT NULL DEFAULT 'unsure',
      risk_reasoning TEXT DEFAULT '',
      steps_taken TEXT DEFAULT '',
      reported_on DATE,
      notified_on DATE,
      created_by INTEGER,
      created_by_name TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    // a customer whose personal details were erased on request (PIPEDA); their sales stay for tax records
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS erased_at TIMESTAMPTZ`,
    // the studio's sign-in rules start with two-step sign-in required for admins
    sql`INSERT INTO settings (key, value, updated_at) VALUES ('security', ${JSON.stringify({ require2fa: "admins", allowRemember: true })}, now())
        ON CONFLICT (key) DO NOTHING`,
    sql`INSERT INTO settings (key, value, updated_at) VALUES ('v6_schema', ${JSON.stringify({ v: V6_SCHEMA_VERSION })}, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
  ]);
}
