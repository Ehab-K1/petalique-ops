import { str, num, int, dateOrNull, oneOf, fail } from "./api";
import { STAGES, PRIORITIES, CONSENT_TYPES } from "./crm-constants";
import { logActivity } from "./activity";
import { refreshNextFollowUp } from "./crm";
import { todayISO, addBusinessDays } from "./dates";

/* Field cleaning for CRM records — the single place input is validated. */

export function cleanAccount(b) {
  const name = str(b.name, 160);
  if (!name) fail(400, "Company name is required.");
  const email = str(b.email, 160).toLowerCase();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, "That business email doesn't look right.");
  return {
    name, email,
    industry: str(b.industry, 80),
    website: str(b.website, 200),
    address: str(b.address, 300),
    city: str(b.city, 80),
    locations_count: int(b.locations_count),
    phone: str(b.phone, 40),
    linkedin: str(b.linkedin, 200),
    instagram: str(b.instagram, 120),
    existing_supplier: str(b.existing_supplier, 160),
    purchase_frequency: str(b.purchase_frequency, 80),
    est_order_qty: str(b.est_order_qty, 80),
    est_monthly_budget: num(b.est_monthly_budget),
    annual_potential: num(b.annual_potential),
    lead_source: str(b.lead_source, 80),
    owner_id: int(b.owner_id),
    status: oneOf(b.status, ["prospect", "qualified", "customer", "unqualified", "churned"], "prospect"),
    lead_score: b.lead_score === "" || b.lead_score == null ? null : Math.max(0, Math.min(100, int(b.lead_score) || 0)),
    notes: str(b.notes, 4000),
    next_follow_up: dateOrNull(b.next_follow_up),
  };
}

export function cleanContact(b, kindDefault = "b2c") {
  const name = str(b.name, 160);
  if (!name) fail(400, "Name is required.");
  const email = str(b.email, 160).toLowerCase();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, "That email address doesn't look right.");
  const consent = oneOf(b.consent_type, CONSENT_TYPES.map(([k]) => k), "none");
  return {
    kind: oneOf(b.kind, ["b2b", "b2c"], kindDefault),
    account_id: int(b.account_id),
    name, email,
    title: str(b.title, 120),
    phone: str(b.phone, 40),
    linkedin: str(b.linkedin, 200),
    instagram: str(b.instagram, 120),
    preferred_channel: str(b.preferred_channel, 40),
    is_decision_maker: !!b.is_decision_maker,
    is_primary: !!b.is_primary,
    occasion: str(b.occasion, 80),
    requested_arrangement: str(b.requested_arrangement, 300),
    preferred_colours: str(b.preferred_colours, 160),
    budget: num(b.budget),
    required_date: dateOrNull(b.required_date),
    fulfillment_pref: oneOf(b.fulfillment_pref, ["", "delivery", "pickup"], ""),
    consent_type: consent,
    consent_date: dateOrNull(b.consent_date) || (consent !== "none" ? todayISO() : null),
    consent_note: str(b.consent_note, 300),
    lead_source: str(b.lead_source, 80),
    owner_id: int(b.owner_id),
    status: oneOf(b.status, ["new", "contacted", "qualified", "unqualified", "customer", "nurture"], "new"),
    lead_score: b.lead_score === "" || b.lead_score == null ? null : Math.max(0, Math.min(100, int(b.lead_score) || 0)),
    notes: str(b.notes, 4000),
    next_follow_up: dateOrNull(b.next_follow_up),
  };
}

export function cleanOpportunity(b, existing = {}) {
  const pipeline = oneOf(b.pipeline ?? existing.pipeline, ["b2b", "b2c"], "b2c");
  const stages = STAGES[pipeline].map((s) => s.key);
  return {
    pipeline,
    title: str(b.title, 160),
    stage: oneOf(b.stage ?? existing.stage, stages, stages[0]),
    account_id: int(b.account_id),
    contact_id: int(b.contact_id),
    value: Math.max(0, num(b.value) || 0),
    monthly_value: num(b.monthly_value),
    owner_id: int(b.owner_id),
    priority: oneOf(b.priority, PRIORITIES.map(([k]) => k), "medium"),
    lead_source: str(b.lead_source, 80),
    occasion: str(b.occasion, 80),
    product_requested: str(b.product_requested, 300),
    required_date: dateOrNull(b.required_date),
    expected_close: dateOrNull(b.expected_close),
    next_follow_up: dateOrNull(b.next_follow_up),
    next_action: str(b.next_action, 200),
    notes: str(b.notes, 4000),
  };
}

const FIRST_ACTION = {
  b2b: "Make first call + send intro email",
  b2c: "Respond to inquiry",
};

/*
 * Create an opportunity and guarantee it has a next step: a real task, owned,
 * with a due date. ("Every opportunity must have an owner, stage, value and
 * next actionable step.")
 */
export async function createOpportunity(sql, user, o, { customerId = null } = {}) {
  const ownerId = o.owner_id || user.id;
  const nextAction = o.next_action || FIRST_ACTION[o.pipeline];
  const due = o.next_follow_up || (o.pipeline === "b2c" ? todayISO() : addBusinessDays(todayISO(), 1));
  const [opp] = await sql`INSERT INTO opportunities (pipeline, title, stage, status, account_id, contact_id, customer_id,
      value, monthly_value, owner_id, priority, lead_source, occasion, product_requested, required_date,
      expected_close, next_follow_up, next_action, notes, created_by)
    VALUES (${o.pipeline}, ${o.title || "New deal"}, ${o.stage}, 'open', ${o.account_id}, ${o.contact_id}, ${customerId},
      ${o.value}, ${o.monthly_value}, ${ownerId}, ${o.priority}, ${o.lead_source}, ${o.occasion}, ${o.product_requested},
      ${o.required_date}, ${o.expected_close}, ${due}, ${nextAction}, ${o.notes}, ${user.id})
    RETURNING *`;
  await sql`INSERT INTO stage_history (opportunity_id, pipeline, from_stage, to_stage, user_id)
    VALUES (${opp.id}, ${opp.pipeline}, NULL, ${opp.stage}, ${user.id})`;
  await sql`INSERT INTO tasks (title, type, due_date, priority, assignee_id, opportunity_id, account_id, contact_id, customer_id, created_by)
    VALUES (${nextAction}, ${o.pipeline === "b2c" ? "message" : "call"}, ${due}, ${o.priority === "hot" ? "high" : "medium"},
      ${ownerId}, ${opp.id}, ${o.account_id}, ${o.contact_id}, ${customerId}, ${user.id})`;
  await refreshNextFollowUp(sql, opp.id);
  await logActivity(sql, user, "created", "opportunity", opp.id, `created ${o.pipeline.toUpperCase()} deal “${opp.title}”`);
  return opp;
}
