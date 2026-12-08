/*
 * v4 — Sales CRM schema.
 *
 * Every statement is additive (CREATE ... IF NOT EXISTS / ADD COLUMN IF NOT
 * EXISTS / CREATE OR REPLACE). Nothing existing is dropped, renamed or
 * rewritten, so the live v3 app keeps working against the same database.
 *
 * The whole block runs as one transaction behind a Postgres advisory lock, so
 * two serverless instances cold-starting together can't race each other.
 */
export const CRM_SCHEMA_VERSION = 1;

export async function runCrmMigrations(sql) {
  // Cheap check first: once this schema version is in place, a cold start costs
  // one SELECT instead of re-running every CREATE/ALTER (which take table locks).
  const [done] = await sql`SELECT value FROM settings WHERE key = 'crm_schema'`;
  if (Number(done?.value?.v) >= CRM_SCHEMA_VERSION) return;

  const q = [
    sql`SELECT pg_advisory_xact_lock(424242)`,

    /* ---- change feed: powers live refresh across every open page ---- */
    sql`CREATE TABLE IF NOT EXISTS sync_state (
      scope TEXT PRIMARY KEY,
      version BIGINT NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    // Statement-level trigger: one cheap counter bump per write statement.
    // Wrapped in its own exception block so it can never fail a real write.
    sql`CREATE OR REPLACE FUNCTION pf_touch() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        BEGIN
          INSERT INTO sync_state (scope, version, updated_at)
          VALUES (TG_TABLE_NAME, 1, clock_timestamp())
          ON CONFLICT (scope) DO UPDATE
            SET version = sync_state.version + 1, updated_at = clock_timestamp();
        EXCEPTION WHEN others THEN NULL;
        END;
        RETURN NULL;
      END
    $fn$`,

    /* ---- idempotency: repeated clicks / retries return the first result ---- */
    sql`CREATE TABLE IF NOT EXISTS idempotency_keys (
      key TEXT PRIMARY KEY,
      scope TEXT NOT NULL DEFAULT '',
      result JSONB,
      created_at TIMESTAMPTZ DEFAULT now()
    )`,

    /* ---- business accounts (B2B companies) ---- */
    sql`CREATE TABLE IF NOT EXISTS accounts (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      industry TEXT DEFAULT '',
      website TEXT DEFAULT '',
      address TEXT DEFAULT '',
      city TEXT DEFAULT '',
      locations_count INTEGER,
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      linkedin TEXT DEFAULT '',
      instagram TEXT DEFAULT '',
      existing_supplier TEXT DEFAULT '',
      purchase_frequency TEXT DEFAULT '',
      est_order_qty TEXT DEFAULT '',
      est_monthly_budget NUMERIC,
      annual_potential NUMERIC,
      lead_source TEXT DEFAULT '',
      owner_id INTEGER,
      status TEXT NOT NULL DEFAULT 'prospect',
      lead_score INTEGER,
      notes TEXT DEFAULT '',
      next_follow_up DATE,
      customer_id INTEGER,
      import_batch TEXT,
      created_by INTEGER,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now(),
      archived_at TIMESTAMPTZ,
      deleted_at TIMESTAMPTZ
    )`,

    /* ---- people: B2B decision-makers and B2C leads ---- */
    sql`CREATE TABLE IF NOT EXISTS contacts (
      id SERIAL PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'b2c',
      account_id INTEGER,
      customer_id INTEGER,
      name TEXT NOT NULL,
      title TEXT DEFAULT '',
      email TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      linkedin TEXT DEFAULT '',
      instagram TEXT DEFAULT '',
      preferred_channel TEXT DEFAULT '',
      is_decision_maker BOOLEAN NOT NULL DEFAULT false,
      is_primary BOOLEAN NOT NULL DEFAULT false,
      occasion TEXT DEFAULT '',
      requested_arrangement TEXT DEFAULT '',
      preferred_colours TEXT DEFAULT '',
      budget NUMERIC,
      required_date DATE,
      fulfillment_pref TEXT DEFAULT '',
      consent_type TEXT NOT NULL DEFAULT 'none',
      consent_date DATE,
      consent_note TEXT DEFAULT '',
      lead_source TEXT DEFAULT '',
      owner_id INTEGER,
      status TEXT NOT NULL DEFAULT 'new',
      lead_score INTEGER,
      notes TEXT DEFAULT '',
      next_follow_up DATE,
      import_batch TEXT,
      created_by INTEGER,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now(),
      archived_at TIMESTAMPTZ,
      deleted_at TIMESTAMPTZ
    )`,

    /* ---- opportunities: one per deal, in either pipeline ---- */
    sql`CREATE TABLE IF NOT EXISTS opportunities (
      id SERIAL PRIMARY KEY,
      pipeline TEXT NOT NULL DEFAULT 'b2c',
      title TEXT NOT NULL DEFAULT '',
      stage TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      account_id INTEGER,
      contact_id INTEGER,
      customer_id INTEGER,
      value NUMERIC NOT NULL DEFAULT 0,
      monthly_value NUMERIC,
      owner_id INTEGER,
      priority TEXT NOT NULL DEFAULT 'medium',
      lead_source TEXT DEFAULT '',
      occasion TEXT DEFAULT '',
      product_requested TEXT DEFAULT '',
      required_date DATE,
      expected_close DATE,
      last_contact_at TIMESTAMPTZ,
      next_follow_up DATE,
      next_action TEXT DEFAULT '',
      lost_reason TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      quote_id INTEGER,
      order_id INTEGER,
      source_order_id INTEGER,
      conversion_lock TIMESTAMPTZ,
      stage_changed_at TIMESTAMPTZ DEFAULT now(),
      won_at TIMESTAMPTZ,
      lost_at TIMESTAMPTZ,
      created_by INTEGER,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_opp_source_order ON opportunities (source_order_id) WHERE source_order_id IS NOT NULL`,

    sql`CREATE TABLE IF NOT EXISTS stage_history (
      id SERIAL PRIMARY KEY,
      opportunity_id INTEGER NOT NULL,
      pipeline TEXT NOT NULL,
      from_stage TEXT,
      to_stage TEXT NOT NULL,
      user_id INTEGER,
      seconds_in_prev INTEGER,
      changed_at TIMESTAMPTZ DEFAULT now()
    )`,

    sql`CREATE TABLE IF NOT EXISTS sales_activities (
      id SERIAL PRIMARY KEY,
      type TEXT NOT NULL,
      channel TEXT DEFAULT '',
      outcome TEXT DEFAULT '',
      occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      owner_id INTEGER,
      opportunity_id INTEGER,
      account_id INTEGER,
      contact_id INTEGER,
      customer_id INTEGER,
      subject TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      next_action TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`,

    sql`CREATE TABLE IF NOT EXISTS tasks (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'todo',
      due_date DATE,
      due_time TEXT DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'open',
      assignee_id INTEGER,
      opportunity_id INTEGER,
      account_id INTEGER,
      contact_id INTEGER,
      customer_id INTEGER,
      order_id INTEGER,
      contract_id INTEGER,
      po_id INTEGER,
      enrollment_id INTEGER,
      step_index INTEGER,
      dedupe_key TEXT,
      notes TEXT DEFAULT '',
      completed_at TIMESTAMPTZ,
      created_by INTEGER,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_tasks_dedupe ON tasks (dedupe_key) WHERE dedupe_key IS NOT NULL`,

    sql`CREATE TABLE IF NOT EXISTS cadence_templates (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      pipeline TEXT NOT NULL DEFAULT 'b2b',
      steps JSONB NOT NULL DEFAULT '[]',
      business_days BOOLEAN NOT NULL DEFAULT false,
      is_default BOOLEAN NOT NULL DEFAULT false,
      active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`,
    sql`CREATE TABLE IF NOT EXISTS cadence_enrollments (
      id SERIAL PRIMARY KEY,
      template_id INTEGER NOT NULL,
      opportunity_id INTEGER,
      contact_id INTEGER,
      owner_id INTEGER,
      status TEXT NOT NULL DEFAULT 'active',
      reason TEXT DEFAULT '',
      start_date DATE NOT NULL DEFAULT CURRENT_DATE,
      timezone TEXT DEFAULT 'America/Toronto',
      paused_at TIMESTAMPTZ,
      created_by INTEGER,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now()
    )`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_enroll_live ON cadence_enrollments (opportunity_id)
        WHERE status IN ('active','paused') AND opportunity_id IS NOT NULL`,

    sql`CREATE TABLE IF NOT EXISTS contracts (
      id SERIAL PRIMARY KEY,
      account_id INTEGER NOT NULL,
      opportunity_id INTEGER,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      start_date DATE,
      end_date DATE,
      renewal_date DATE,
      est_monthly_value NUMERIC,
      min_order_qty TEXT DEFAULT '',
      product_requirements TEXT DEFAULT '',
      agreed_prices JSONB NOT NULL DEFAULT '[]',
      volume_discounts TEXT DEFAULT '',
      delivery_schedule TEXT DEFAULT '',
      billing_frequency TEXT DEFAULT '',
      payment_terms TEXT DEFAULT '',
      deposit_requirements TEXT DEFAULT '',
      document_links TEXT DEFAULT '',
      manager_id INTEGER,
      notes TEXT DEFAULT '',
      created_by INTEGER,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`,

    sql`CREATE TABLE IF NOT EXISTS pricing_agreements (
      id SERIAL PRIMARY KEY,
      account_id INTEGER NOT NULL,
      contract_id INTEGER,
      product TEXT NOT NULL,
      unit_price NUMERIC NOT NULL DEFAULT 0,
      min_qty INTEGER,
      discount_pct NUMERIC DEFAULT 0,
      valid_from DATE,
      valid_to DATE,
      notes TEXT DEFAULT '',
      created_by INTEGER,
      created_at TIMESTAMPTZ DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`,

    sql`CREATE TABLE IF NOT EXISTS purchase_orders (
      id SERIAL PRIMARY KEY,
      po_number TEXT DEFAULT '',
      account_id INTEGER NOT NULL,
      contract_id INTEGER,
      opportunity_id INTEGER,
      items JSONB NOT NULL DEFAULT '[]',
      tax_rate NUMERIC DEFAULT 13,
      delivery_cost NUMERIC DEFAULT 0,
      fulfilment_date DATE,
      est_direct_costs NUMERIC DEFAULT 0,
      actual_direct_costs NUMERIC,
      status TEXT NOT NULL DEFAULT 'draft',
      recurrence TEXT DEFAULT '',
      recurrence_end DATE,
      parent_id INTEGER,
      review JSONB NOT NULL DEFAULT '{}',
      order_id INTEGER,
      invoice_id INTEGER,
      approve_lock TIMESTAMPTZ,
      approved_by INTEGER,
      approved_at TIMESTAMPTZ,
      notes TEXT DEFAULT '',
      created_by INTEGER,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_po_occurrence ON purchase_orders (parent_id, fulfilment_date) WHERE parent_id IS NOT NULL`,

    sql`CREATE TABLE IF NOT EXISTS profit_calcs (
      id SERIAL PRIMARY KEY,
      label TEXT DEFAULT '',
      order_kind TEXT DEFAULT 'retail',
      opportunity_id INTEGER,
      invoice_id INTEGER,
      po_id INTEGER,
      inputs JSONB NOT NULL DEFAULT '{}',
      results JSONB NOT NULL DEFAULT '{}',
      created_by INTEGER,
      created_at TIMESTAMPTZ DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`,

    sql`CREATE TABLE IF NOT EXISTS sales_goals (
      id SERIAL PRIMARY KEY,
      user_id INTEGER,
      period TEXT NOT NULL DEFAULT 'monthly',
      metric TEXT NOT NULL DEFAULT 'revenue',
      pipeline TEXT NOT NULL DEFAULT 'all',
      target NUMERIC NOT NULL DEFAULT 0,
      created_by INTEGER,
      updated_at TIMESTAMPTZ DEFAULT now()
    )`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_goal ON sales_goals (COALESCE(user_id, 0), period, metric, pipeline)`,

    /* ---- links into the existing modules (additive columns) ---- */
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS submission_key TEXT`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_submission ON orders (submission_key) WHERE submission_key IS NOT NULL`,
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS opportunity_id INTEGER`,
    sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS po_id INTEGER`,
    sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS opportunity_id INTEGER`,
    sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS valid_until DATE`,
    sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS po_id INTEGER`,
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS category TEXT`,
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS account_id INTEGER`,
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS preferred_flowers TEXT DEFAULT ''`,
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS preferred_colours TEXT DEFAULT ''`,
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS preferred_channel TEXT DEFAULT ''`,
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS consent_type TEXT DEFAULT 'none'`,
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS consent_date DATE`,
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS birthday TEXT DEFAULT ''`,
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS anniversary TEXT DEFAULT ''`,
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS occasions JSONB NOT NULL DEFAULT '[]'`,
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS owner_id INTEGER`,
    sql`ALTER TABLE customers ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ`,

    /* ---- indexes ---- */
    sql`CREATE INDEX IF NOT EXISTS idx_opp_pipeline ON opportunities (pipeline, stage) WHERE deleted_at IS NULL`,
    sql`CREATE INDEX IF NOT EXISTS idx_opp_owner ON opportunities (owner_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_opp_account ON opportunities (account_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_opp_contact ON opportunities (contact_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_opp_customer ON opportunities (customer_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_contacts_account ON contacts (account_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_contacts_customer ON contacts (customer_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_act_opp ON sales_activities (opportunity_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_act_owner_time ON sales_activities (owner_id, occurred_at)`,
    sql`CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks (status, due_date)`,
    sql`CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks (assignee_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_hist_opp ON stage_history (opportunity_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_po_account ON purchase_orders (account_id)`,
  ];

  // Attach the change-feed trigger to every table a page might display.
  const watched = [
    "orders", "customers", "payments", "invoices", "expenses", "inventory_batches", "catalog_items",
    "accounts", "contacts", "opportunities", "sales_activities", "tasks", "cadence_enrollments",
    "cadence_templates", "contracts", "pricing_agreements", "purchase_orders", "profit_calcs", "sales_goals",
  ];
  for (const t of watched) {
    // identifiers can't be bound parameters; the list above is a fixed allowlist
    q.push(rawTrigger(sql, t));
  }
  q.push(sql`INSERT INTO settings (key, value, updated_at) VALUES ('crm_schema', ${JSON.stringify({ v: CRM_SCHEMA_VERSION, at: new Date().toISOString() })}, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
  await sql.transaction(q);
}

function rawTrigger(sql, table) {
  if (!/^[a-z_]+$/.test(table)) throw new Error("bad table name");
  const stmt = `CREATE OR REPLACE TRIGGER pf_touch_${table}
    AFTER INSERT OR UPDATE OR DELETE ON ${table}
    FOR EACH STATEMENT EXECUTE FUNCTION pf_touch()`;
  return sql(stmt, []);
}
