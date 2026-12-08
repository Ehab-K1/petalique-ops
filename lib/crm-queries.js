import { ownerScope } from "./permissions";

/* Read models for CRM pages. Every list is filtered by the viewer's scope. */

export const plain = (x) => JSON.parse(JSON.stringify(x));

export async function loadUsers(sql) {
  return sql`SELECT id, name, role FROM users ORDER BY name ASC`;
}

export async function loadPipeline(sql, user, crm, pipeline) {
  const scope = ownerScope(user, crm);
  return sql`SELECT o.*,
      a.name AS account_name, a.industry, a.city AS account_city,
      c.name AS contact_name, c.title AS contact_title, c.phone AS contact_phone, c.email AS contact_email,
      c.consent_type,
      u.name AS owner_name,
      cu.name AS customer_name,
      (SELECT COUNT(*)::int FROM tasks t WHERE t.opportunity_id = o.id AND t.status = 'open' AND t.deleted_at IS NULL) AS open_tasks,
      (SELECT status FROM cadence_enrollments e WHERE e.opportunity_id = o.id AND e.status IN ('active','paused') LIMIT 1) AS cadence_status,
      ord.status AS order_status
    FROM opportunities o
    LEFT JOIN accounts a ON a.id = o.account_id
    LEFT JOIN contacts c ON c.id = o.contact_id
    LEFT JOIN users u ON u.id = o.owner_id
    LEFT JOIN customers cu ON cu.id = o.customer_id
    LEFT JOIN orders ord ON ord.id = o.order_id
    WHERE o.deleted_at IS NULL AND o.pipeline = ${pipeline}
      AND (${scope}::int IS NULL OR o.owner_id = ${scope}::int OR o.owner_id IS NULL)
      AND (o.status IN ('open','nurture') OR COALESCE(o.won_at, o.lost_at, o.updated_at) >= now() - interval '90 days')
    ORDER BY CASE o.priority WHEN 'hot' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
             o.next_follow_up ASC NULLS LAST, o.id DESC
    LIMIT 800`;
}

export async function loadLeads(sql, user, crm, { archived = false } = {}) {
  const scope = ownerScope(user, crm);
  const accounts = await sql`SELECT a.*, u.name AS owner_name,
      pc.name AS dm_name, pc.title AS dm_title, pc.email AS dm_email, pc.phone AS dm_phone, pc.id AS dm_id,
      (SELECT COUNT(*)::int FROM contacts x WHERE x.account_id = a.id AND x.deleted_at IS NULL) AS contact_count,
      (SELECT COUNT(*)::int FROM opportunities o WHERE o.account_id = a.id AND o.status = 'open' AND o.deleted_at IS NULL) AS open_deals,
      (SELECT MAX(occurred_at) FROM sales_activities s WHERE s.account_id = a.id AND s.deleted_at IS NULL) AS last_contact
    FROM accounts a
    LEFT JOIN users u ON u.id = a.owner_id
    LEFT JOIN LATERAL (SELECT * FROM contacts x WHERE x.account_id = a.id AND x.deleted_at IS NULL
                       ORDER BY x.is_primary DESC, x.is_decision_maker DESC, x.id ASC LIMIT 1) pc ON true
    WHERE a.deleted_at IS NULL AND ((a.archived_at IS NOT NULL) = ${archived})
      AND (${scope}::int IS NULL OR a.owner_id = ${scope}::int OR a.owner_id IS NULL)
    ORDER BY a.updated_at DESC NULLS LAST LIMIT 1500`;
  const people = await sql`SELECT c.*, u.name AS owner_name,
      (SELECT COUNT(*)::int FROM opportunities o WHERE o.contact_id = c.id AND o.status = 'open' AND o.deleted_at IS NULL) AS open_deals,
      (SELECT MAX(occurred_at) FROM sales_activities s WHERE s.contact_id = c.id AND s.deleted_at IS NULL) AS last_contact
    FROM contacts c
    LEFT JOIN users u ON u.id = c.owner_id
    WHERE c.deleted_at IS NULL AND c.kind = 'b2c' AND ((c.archived_at IS NOT NULL) = ${archived})
      AND (${scope}::int IS NULL OR c.owner_id = ${scope}::int OR c.owner_id IS NULL)
    ORDER BY c.updated_at DESC NULLS LAST LIMIT 1500`;
  return { accounts, people };
}

export async function loadTimeline(sql, { opportunityIds = [], accountId = null, contactId = null, customerId = null }, limit = 60) {
  const ids = opportunityIds.length ? opportunityIds : [0];
  return sql`SELECT s.*, u.name AS owner_name FROM sales_activities s
    LEFT JOIN users u ON u.id = s.owner_id
    WHERE s.deleted_at IS NULL AND (
      s.opportunity_id = ANY(${ids}::int[])
      OR (${accountId}::int IS NOT NULL AND s.account_id = ${accountId}::int)
      OR (${contactId}::int IS NOT NULL AND s.contact_id = ${contactId}::int)
      OR (${customerId}::int IS NOT NULL AND s.customer_id = ${customerId}::int)
    )
    ORDER BY s.occurred_at DESC LIMIT ${limit}`;
}

export async function loadTasksFor(sql, where) {
  const { opportunityIds = [], accountId = null, contactId = null, customerId = null } = where;
  const ids = opportunityIds.length ? opportunityIds : [0];
  return sql`SELECT t.*, u.name AS assignee_name FROM tasks t
    LEFT JOIN users u ON u.id = t.assignee_id
    WHERE t.deleted_at IS NULL AND t.status IN ('open','paused') AND (
      t.opportunity_id = ANY(${ids}::int[])
      OR (${accountId}::int IS NOT NULL AND t.account_id = ${accountId}::int)
      OR (${contactId}::int IS NOT NULL AND t.contact_id = ${contactId}::int)
      OR (${customerId}::int IS NOT NULL AND t.customer_id = ${customerId}::int)
    )
    ORDER BY t.due_date ASC, t.id ASC LIMIT 50`;
}

export async function loadAudit(sql, pairs, limit = 40) {
  // pairs: [[entity, id], ...] from the general activity log (who changed what)
  if (!pairs.length) return [];
  const ents = pairs.map((p) => p[0]);
  const ids = pairs.map((p) => p[1] || 0);
  return sql`SELECT a.* FROM activity a
    JOIN unnest(${ents}::text[], ${ids}::int[]) AS k(entity, id) ON a.entity = k.entity AND a.entity_id = k.id
    ORDER BY a.created_at DESC LIMIT ${limit}`;
}

/* Orders, invoices/quotes and payments for one or more customer records. */
export async function loadCustomerMoney(sql, customerIds) {
  const ids = customerIds.filter(Boolean);
  if (!ids.length) return { orders: [], invoices: [], payments: [] };
  const [orders, invoices, payments] = await Promise.all([
    sql`SELECT id, customer_id, delivery_date, status, payment_status, total, items_desc, occasion, fulfillment_type
        FROM orders WHERE customer_id = ANY(${ids}::int[]) AND deleted_at IS NULL ORDER BY delivery_date DESC LIMIT 60`,
    sql`SELECT i.*, COALESCE((SELECT SUM(amount) FROM payments p WHERE p.invoice_id = i.id AND p.deleted_at IS NULL),0)::numeric AS paid
        FROM invoices i WHERE i.customer_id = ANY(${ids}::int[]) AND i.deleted_at IS NULL ORDER BY i.created_at DESC LIMIT 40`,
    sql`SELECT p.* FROM payments p WHERE p.deleted_at IS NULL AND (p.customer_id = ANY(${ids}::int[])
          OR p.order_id IN (SELECT id FROM orders WHERE customer_id = ANY(${ids}::int[])))
        ORDER BY p.paid_date DESC LIMIT 60`,
  ]);
  return { orders, invoices, payments };
}

/* Things you can attach an activity or task to — for pickers. */
export async function loadTargets(sql, user, crm) {
  const scope = (await import("./permissions")).ownerScope(user, crm);
  const [opps, contacts, accounts] = await Promise.all([
    sql`SELECT id, title, pipeline FROM opportunities WHERE deleted_at IS NULL AND status IN ('open','nurture')
        AND (${scope}::int IS NULL OR owner_id = ${scope}::int OR owner_id IS NULL) ORDER BY updated_at DESC LIMIT 300`,
    sql`SELECT id, name, kind FROM contacts WHERE deleted_at IS NULL AND archived_at IS NULL
        AND (${scope}::int IS NULL OR owner_id = ${scope}::int OR owner_id IS NULL) ORDER BY updated_at DESC LIMIT 300`,
    sql`SELECT id, name FROM accounts WHERE deleted_at IS NULL AND archived_at IS NULL
        AND (${scope}::int IS NULL OR owner_id = ${scope}::int OR owner_id IS NULL) ORDER BY updated_at DESC LIMIT 300`,
  ]);
  return [
    ...opps.map((o) => ({ value: `opp:${o.id}`, label: `Deal · ${o.title} (${o.pipeline.toUpperCase()})` })),
    ...accounts.map((a) => ({ value: `account:${a.id}`, label: `Business · ${a.name}` })),
    ...contacts.map((c) => ({ value: `contact:${c.id}`, label: `${c.kind === "b2b" ? "Contact" : "Lead"} · ${c.name}` })),
  ];
}

export async function loadTasks(sql, user, crm, { assignee = null, includeDoneDays = 14 } = {}) {
  const scope = (await import("./permissions")).ownerScope(user, crm);
  return sql`SELECT t.*, u.name AS assignee_name,
      COALESCE(o.title, c.name, a.name, cu.name, CASE WHEN t.order_id IS NOT NULL THEN 'Order #' || t.order_id END,
               ct.title, CASE WHEN t.po_id IS NOT NULL THEN 'PO #' || t.po_id END) AS related_label,
      o.pipeline
    FROM tasks t
    LEFT JOIN users u ON u.id = t.assignee_id
    LEFT JOIN opportunities o ON o.id = t.opportunity_id
    LEFT JOIN contacts c ON c.id = t.contact_id
    LEFT JOIN accounts a ON a.id = t.account_id
    LEFT JOIN customers cu ON cu.id = t.customer_id
    LEFT JOIN contracts ct ON ct.id = t.contract_id
    WHERE t.deleted_at IS NULL
      -- tasks belonging to a deal / lead / business that was deleted are hidden with it
      AND (t.opportunity_id IS NULL OR o.deleted_at IS NULL)
      AND (t.contact_id IS NULL OR c.deleted_at IS NULL)
      AND (t.account_id IS NULL OR a.deleted_at IS NULL)
      AND (t.status IN ('open','paused') OR (t.status = 'done' AND t.completed_at >= now() - (${includeDoneDays} || ' days')::interval))
      AND (${scope}::int IS NULL OR t.assignee_id = ${scope}::int OR t.assignee_id IS NULL)
      AND (${assignee}::int IS NULL OR t.assignee_id = ${assignee}::int)
    ORDER BY t.due_date ASC NULLS LAST, t.due_time ASC, t.id ASC
    LIMIT 1500`;
}
