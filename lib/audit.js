/*
 * The audit log: every change written through logActivity(), plus sign-in
 * attempts from auth_events. Filters arrive as URL params and are applied with
 * "(param IS NULL OR …)" guards, so one statement covers every combination.
 */
import { deviceLabel, stamp, clock, studioDay } from "./when.js";

/* area key → label, and the entity names that belong to it (trash uses short names) */
export const AREAS = [
  ["order", "Orders", ["order"]],
  ["invoice", "Invoices & quotes", ["invoice"]],
  ["payment", "Payments", ["payment"]],
  ["customer", "Customers", ["customer"]],
  ["inventory", "Inventory", ["inventory"]],
  ["expense", "Expenses", ["expense"]],
  ["opportunity", "Deals", ["opportunity", "deal"]],
  ["account", "Businesses", ["account", "business"]],
  ["contact", "Leads & contacts", ["contact", "lead"]],
  ["sales_activity", "Outreach", ["sales_activity"]],
  ["task", "Tasks", ["task"]],
  ["contract", "Contracts", ["contract"]],
  ["purchase_order", "Purchase orders", ["purchase_order"]],
  ["catalog", "Catalog", ["catalog"]],
  ["report", "Reports & downloads", ["report", "backup"]],
  ["settings", "Settings", ["settings"]],
  ["user", "Team", ["user"]],
  ["signin", "Sign-ins", []],
];

const ENTITY_AREA = Object.fromEntries(AREAS.flatMap(([k, , list]) => list.map((e) => [e, k])));
export const areaLabel = (entity) => {
  const k = ENTITY_AREA[entity] || entity;
  return (AREAS.find(([a]) => a === k) || [])[1] || String(entity || "").replace(/_/g, " ");
};

export const ACTION_WORDS = {
  created: "Created",
  added: "Added",
  logged: "Logged",
  updated: "Edited",
  status: "Status changed",
  payment_status: "Payment status",
  stage: "Stage moved",
  assigned: "Reassigned",
  converted: "Converted",
  merged: "Merged",
  deleted: "Deleted",
  restored: "Restored",
  purged: "Deleted for good",
  exported: "Downloaded",
  cadence: "Follow-up plan",
  quote: "Quote drafted",
  priced: "Priced",
  opt_out: "Opted out",
  renewed: "Renewed",
  completed: "Completed",
  target: "Targets set",
  retention: "Retention",
  signed_in: "Signed in",
  failed: "Failed sign-in",
  emailed: "Emailed",
  signed: "Signed",
  payment: "Payment",
  changes: "Changes asked",
};
export const actionWord = (a) => ACTION_WORDS[a] || String(a || "").replace(/_/g, " ");

/* bead colour family for an action */
export function actionTone(a) {
  if (["deleted", "purged", "failed"].includes(a)) return "bad";
  if (["exported"].includes(a)) return "warn";
  if (["restored"].includes(a)) return "brand";
  if (["created", "added", "logged", "converted", "renewed", "completed", "signed_in"].includes(a)) return "ok";
  return "plain";
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/* URL params → a clean filter (anything unrecognised is dropped) */
export function auditFilters(sp = {}) {
  const get = (k) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const area = AREAS.some(([k]) => k === get("area")) ? get("area") : null;
  const who = String(get("who") || "");
  const whoId = /^\d+$/.test(who) ? Number(who) : null;
  const system = who === "system" && area !== "signin";
  let action = String(get("action") || "") || null;
  if (area === "signin") action = ["signed_in", "failed"].includes(action) ? action : null;
  else if (action && !/^[a-z_]{2,30}$/.test(action)) action = null;
  let from = ISO.test(get("from") || "") ? get("from") : null;
  let to = ISO.test(get("to") || "") ? get("to") : null;
  if (from && to && from > to) [from, to] = [to, from];
  const q = String(get("q") || "").trim().slice(0, 100) || null;
  const page = Math.max(1, Math.min(10000, parseInt(get("page"), 10) || 1));
  return { area, whoId, system, action, from, to, q, page };
}

/* the same filter as a query string (for links, paging and the download) */
export function auditQuery(f, patch = {}) {
  const v = { ...f, ...patch };
  const p = new URLSearchParams();
  if (v.q) p.set("q", v.q);
  if (v.whoId) p.set("who", String(v.whoId));
  else if (v.system) p.set("who", "system");
  if (v.area) p.set("area", v.area);
  if (v.action) p.set("action", v.action);
  if (v.from) p.set("from", v.from);
  if (v.to) p.set("to", v.to);
  if (v.page && v.page > 1) p.set("page", String(v.page));
  return p.toString();
}

export const isFiltered = (f) => !!(f.q || f.whoId || f.system || f.area || f.action || f.from || f.to);

const likeOf = (q) => (q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null);

/* Where a row points: the record's own page when it has one */
export function recordHref(entity, id, action) {
  if (action === "purged") return null;
  if (action === "deleted" && ["order", "customer", "invoice", "payment", "expense", "opportunity", "deal", "account", "business", "contact", "lead"].includes(entity)) {
    return "/settings?tab=trash";
  }
  switch (entity) {
    case "order": return id ? `/orders/${id}` : "/orders";
    case "customer": return id ? `/customers/${id}` : "/customers";
    case "invoice": return id ? `/invoices?open=${id}` : "/invoices";
    case "payment": return "/payments";
    case "expense": return "/expenses";
    case "inventory": return "/inventory";
    case "opportunity": case "deal": return id ? `/crm/opportunities/${id}` : "/crm";
    case "account": case "business": return id ? `/crm/accounts/${id}` : "/crm/leads";
    case "contact": case "lead": return id ? `/crm/contacts/${id}` : "/crm/leads";
    case "purchase_order": return id ? `/crm/po/${id}` : "/crm/contracts";
    case "contract": return "/crm/contracts";
    case "task": return "/crm/tasks";
    case "sales_activity": return "/crm/activities";
    case "catalog": return "/settings?tab=catalog";
    case "settings": return "/settings";
    case "user": return "/team";
    case "report": return "/reports";
    default: return null;
  }
}

function activityRow(r) {
  return {
    key: `a${r.id}`,
    at: r.created_at,
    day: studioDay(r.created_at),
    time: clock(r.created_at),
    when: stamp(r.created_at),
    who: r.user_name || "System",
    userId: r.user_id,
    action: r.action,
    actionWord: actionWord(r.action),
    tone: actionTone(r.action),
    area: areaLabel(r.entity),
    entity: r.entity,
    entityId: r.entity_id,
    summary: r.summary || "",
    href: recordHref(r.entity, r.entity_id, r.action),
  };
}

const REASON_WORDS = { "wrong password": "wrong password", locked: "locked after too many tries", deactivated: "access is turned off" };

function signinRow(r) {
  const device = deviceLabel(r.user_agent);
  let summary;
  if (r.ok) summary = `signed in from ${device || "an unknown device"}`;
  else if (r.reason === "wrong current password") summary = `typed a wrong current password while changing it${device ? ` (${device})` : ""}`;
  else summary = `couldn't sign in: ${REASON_WORDS[r.reason] || r.reason || "failed"}${device ? ` (${device})` : ""}`;
  return {
    key: `s${r.id}`,
    at: r.created_at,
    day: studioDay(r.created_at),
    time: clock(r.created_at),
    when: stamp(r.created_at),
    who: r.user_name || r.email || "Unknown",
    userId: r.user_id,
    action: r.ok ? "signed_in" : "failed",
    actionWord: r.ok ? "Signed in" : "Failed sign-in",
    tone: r.ok ? "ok" : "bad",
    area: "Sign-ins",
    entity: "signin",
    entityId: null,
    summary,
    detail: [r.email, r.ip].filter(Boolean).join(", "),
    href: r.user_id ? "/team" : null,
  };
}

/* One page of the log (or everything up to `limit`, for the download) */
export async function loadAudit(sql, f, { limit = 60, offset = 0 } = {}) {
  const like = likeOf(f.q);
  if (f.area === "signin") {
    const ok = f.action === "signed_in" ? true : f.action === "failed" ? false : null;
    const rows = await sql`
      SELECT e.id, e.created_at, e.user_id, e.email, e.ok, e.reason, e.ip, e.user_agent, u.name AS user_name,
        COUNT(*) OVER()::int AS total
      FROM auth_events e LEFT JOIN users u ON u.id = e.user_id
      WHERE (${f.whoId}::int IS NULL OR e.user_id = ${f.whoId})
        AND (${ok}::boolean IS NULL OR e.ok = ${ok})
        AND (${f.from}::date IS NULL OR (e.created_at AT TIME ZONE 'America/Toronto')::date >= ${f.from}::date)
        AND (${f.to}::date IS NULL OR (e.created_at AT TIME ZONE 'America/Toronto')::date <= ${f.to}::date)
        AND (${like}::text IS NULL OR e.email ILIKE ${like} OR u.name ILIKE ${like} OR e.reason ILIKE ${like} OR e.ip ILIKE ${like})
      ORDER BY e.created_at DESC, e.id DESC
      LIMIT ${limit} OFFSET ${offset}`;
    return { rows: rows.map(signinRow), total: rows[0]?.total || 0 };
  }
  const entities = f.area ? (AREAS.find(([k]) => k === f.area) || [])[2] || [f.area] : null;
  const rows = await sql`
    SELECT id, created_at, user_id, user_name, action, entity, entity_id, summary,
      COUNT(*) OVER()::int AS total
    FROM activity
    WHERE (${f.whoId}::int IS NULL OR user_id = ${f.whoId})
      AND (${!!f.system}::boolean = false OR user_id IS NULL)
      AND (${entities}::text[] IS NULL OR entity = ANY(${entities}::text[]))
      AND (${f.action}::text IS NULL OR action = ${f.action})
      AND (${f.from}::date IS NULL OR (created_at AT TIME ZONE 'America/Toronto')::date >= ${f.from}::date)
      AND (${f.to}::date IS NULL OR (created_at AT TIME ZONE 'America/Toronto')::date <= ${f.to}::date)
      AND (${like}::text IS NULL OR summary ILIKE ${like} OR user_name ILIKE ${like})
    ORDER BY created_at DESC, id DESC
    LIMIT ${limit} OFFSET ${offset}`;
  return { rows: rows.map(activityRow), total: rows[0]?.total || 0 };
}

export const AUDIT_COLUMNS = [
  { key: "when", label: "When (Toronto)" },
  { key: "who", label: "Person" },
  { key: "area", label: "Area" },
  { key: "actionWord", label: "Action" },
  { key: "record", label: "Record" },
  { key: "summary", label: "What happened" },
];

export function auditCsvRows(rows) {
  return rows.map((r) => ({
    ...r,
    record: r.entityId ? `${r.entity} #${r.entityId}` : r.detail || "",
    summary: `${r.who} ${r.summary}`.trim(),
  }));
}
