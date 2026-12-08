/*
 * Sales CRM vocabulary — shared by server routes and client components.
 * Pure data only (no server imports) so it can ship to the browser.
 *
 * Tuned for a GTA floral studio: B2B buyers are planners, venues, hotels,
 * restaurants, offices and retailers on recurring standing orders; B2C buyers
 * come in by occasion (weddings, mehndi/sangeet, Mother's Day, sympathy...).
 */

export const B2B_STAGES = [
  { key: "new_prospect", label: "New Prospect", prob: 5 },
  { key: "contacted", label: "Contacted", prob: 10 },
  { key: "qualified", label: "Qualified", prob: 20 },
  { key: "meeting_booked", label: "Meeting Booked", prob: 30 },
  { key: "meeting_completed", label: "Meeting Completed", prob: 40 },
  { key: "proposal_sent", label: "Proposal Sent", prob: 55 },
  { key: "negotiation", label: "Negotiation", prob: 70 },
  { key: "trial_po", label: "Trial Purchase Order", prob: 85 },
  { key: "closed_won", label: "Closed Won", prob: 100 },
  { key: "closed_lost", label: "Closed Lost", prob: 0 },
  { key: "nurture", label: "Nurture", prob: 3 },
];

export const B2C_STAGES = [
  { key: "new_inquiry", label: "New Inquiry", prob: 10 },
  { key: "contacted", label: "Contacted", prob: 20 },
  { key: "requirements", label: "Requirements Identified", prob: 30 },
  { key: "consultation", label: "Consultation", prob: 40 },
  { key: "quote_sent", label: "Quote Sent", prob: 55 },
  { key: "follow_up", label: "Follow-up", prob: 50 },
  { key: "awaiting_deposit", label: "Awaiting Deposit", prob: 75 },
  { key: "order_confirmed", label: "Order Confirmed", prob: 95 },
  { key: "closed_won", label: "Closed Won", prob: 100 },
  { key: "closed_lost", label: "Closed Lost", prob: 0 },
  { key: "nurture", label: "Nurture", prob: 3 },
];

export const STAGES = { b2b: B2B_STAGES, b2c: B2C_STAGES };
export const CLOSED_STAGES = ["closed_won", "closed_lost"];
export const INACTIVE_STAGES = ["closed_won", "closed_lost", "nurture"];

export function stageLabel(pipeline, key) {
  return (STAGES[pipeline] || []).find((s) => s.key === key)?.label || key;
}
export function stageIndex(pipeline, key) {
  return (STAGES[pipeline] || []).findIndex((s) => s.key === key);
}
export function defaultProbabilities() {
  const out = { b2b: {}, b2c: {} };
  for (const p of ["b2b", "b2c"]) for (const s of STAGES[p]) out[p][s.key] = s.prob;
  return out;
}
export function opportunityStatus(stage) {
  if (stage === "closed_won") return "won";
  if (stage === "closed_lost") return "lost";
  if (stage === "nurture") return "nurture";
  return "open";
}

/* Stages a cadence should stop at — the conversation has moved past cold outreach. */
export const CADENCE_STOP_STAGES = {
  b2b: ["meeting_booked", "meeting_completed", "proposal_sent", "negotiation", "trial_po", "closed_won", "closed_lost"],
  b2c: ["consultation", "order_confirmed", "closed_won", "closed_lost"],
};

export const INDUSTRIES = [
  "Event & wedding planner", "Banquet hall / venue", "Hotel", "Restaurant / café",
  "Corporate office", "Retail boutique", "Grocery / market", "Salon / spa",
  "Funeral home", "Healthcare / clinic", "Real estate / staging", "Photographer / studio",
  "Place of worship", "Florist (wholesale buyer)", "Other",
];

export const LEAD_SOURCES = [
  "Website order form", "Instagram", "TikTok", "Google Business Profile", "Referral",
  "Walk-in", "WhatsApp", "Wedding / bridal show", "Cold call", "LinkedIn",
  "ZoomInfo", "Apollo", "Repeat customer", "Other",
];

export const OCCASIONS = [
  "Wedding", "Mehndi / Sangeet", "Engagement", "Nikkah / Baraat", "Birthday", "Anniversary",
  "Valentine's Day", "Mother's Day", "Graduation", "Baby shower", "Eid", "Diwali",
  "Sympathy", "Corporate event", "Just because", "Other",
];

export const PRIORITIES = [
  ["hot", "Hot"], ["high", "High"], ["medium", "Medium"], ["low", "Low"],
];

export const CHANNELS = [
  ["phone", "Phone"], ["email", "Email"], ["whatsapp", "WhatsApp"], ["instagram", "Instagram DM"],
  ["sms", "Text"], ["linkedin", "LinkedIn"], ["in_person", "In person"],
];

export const ACTIVITY_TYPES = [
  ["cold_call", "Cold call", "phone"],
  ["connected_call", "Connected call", "phone"],
  ["voicemail", "Voicemail", "phone"],
  ["email", "Email", "email"],
  ["instagram", "Instagram message", "instagram"],
  ["linkedin", "LinkedIn message", "linkedin"],
  ["whatsapp", "WhatsApp conversation", "whatsapp"],
  ["meeting", "Meeting", "in_person"],
  ["discovery_call", "Discovery call", "phone"],
  ["sample", "Sample delivered", "in_person"],
  ["proposal", "Proposal sent", "email"],
  ["follow_up", "Follow-up", "phone"],
  ["note", "Note", ""],
];
export const ACTIVITY_LABEL = Object.fromEntries(ACTIVITY_TYPES.map(([k, l]) => [k, l]));
export const CALL_TYPES = ["cold_call", "connected_call", "voicemail", "discovery_call", "follow_up"];
export const MESSAGE_TYPES = ["email", "instagram", "linkedin", "whatsapp"];

export const OUTCOMES = [
  ["no_answer", "No answer"],
  ["voicemail", "Voicemail"],
  ["gatekeeper", "Gatekeeper"],
  ["dm_connected", "Decision-maker connected"],
  ["interested", "Interested"],
  ["not_interested", "Not interested"],
  ["callback", "Callback requested"],
  ["meeting_booked", "Meeting booked"],
  ["wrong_number", "Wrong number"],
  ["replied", "Replied"],
  ["completed", "Completed"],
];
export const OUTCOME_LABEL = Object.fromEntries(OUTCOMES);
/* Outcomes that count as a real conversation with the buyer. */
export const CONVERSATION_OUTCOMES = ["dm_connected", "interested", "not_interested", "callback", "meeting_booked", "replied"];

export const TASK_TYPES = [
  ["call", "Call"], ["email", "Email to prepare"], ["message", "Message (IG / WhatsApp)"],
  ["meeting", "Meeting"], ["proposal_follow_up", "Proposal follow-up"],
  ["quote_follow_up", "Quote follow-up"], ["contract_renewal", "Contract renewal"],
  ["delivery", "Delivery"], ["payment", "Payment follow-up"], ["occasion", "Occasion reminder"],
  ["todo", "To-do"],
];
export const TASK_LABEL = Object.fromEntries(TASK_TYPES);

export const CUSTOMER_CATEGORIES = [
  ["new", "New customer"], ["returning", "Returning customer"], ["vip", "VIP customer"],
  ["wholesale", "Wholesale partner"], ["corporate", "Corporate customer"],
  ["event_planner", "Event planner"], ["retailer", "Retailer"],
];
export const CATEGORY_LABEL = Object.fromEntries(CUSTOMER_CATEGORIES);

/* Default cadences from the spec, adapted to how floral buyers actually respond. */
export const DEFAULT_CADENCES = [
  {
    name: "B2B standing-order outreach", pipeline: "b2b", business_days: true, is_default: true,
    steps: [
      { day: 1, type: "call", title: "Cold call + introductory email" },
      { day: 2, type: "message", title: "LinkedIn or Instagram touch" },
      { day: 4, type: "call", title: "Second call" },
      { day: 6, type: "email", title: "Share catalogue / portfolio (lookbook, sample photos)" },
      { day: 8, type: "call", title: "Third call — offer a sample arrangement" },
      { day: 10, type: "email", title: "Value proposition email (weekly freshness, fixed pricing)" },
      { day: 12, type: "call", title: "Follow-up call" },
      { day: 15, type: "email", title: "Final follow-up" },
      { day: 30, type: "call", title: "Re-engagement check-in" },
    ],
  },
  {
    name: "B2C inquiry follow-up", pipeline: "b2c", business_days: false, is_default: true,
    steps: [
      { day: 1, type: "message", title: "Respond to inquiry (same day)" },
      { day: 2, type: "call", title: "Confirm requirements — date, colours, quantity, budget" },
      { day: 3, type: "quote_follow_up", title: "Quote follow-up" },
      { day: 5, type: "call", title: "Purchase decision follow-up" },
      { day: 7, type: "message", title: "Final follow-up" },
      { day: 30, type: "message", title: "Nurture / re-engagement" },
    ],
  },
];

export const PO_STATUSES = [
  ["draft", "Draft"], ["review", "Needs review"], ["approved", "Approved"],
  ["in_production", "In production"], ["fulfilled", "Fulfilled"], ["cancelled", "Cancelled"],
];
export const CONTRACT_STATUSES = [
  ["draft", "Draft"], ["active", "Active"], ["renewal_due", "Renewal due"],
  ["expired", "Expired"], ["cancelled", "Cancelled"],
];
export const RECURRENCES = [
  ["", "One-time"], ["weekly", "Weekly"], ["biweekly", "Every 2 weeks"], ["monthly", "Monthly"],
];

/* Ontario/Canada: CASL governs commercial electronic messages. */
export const CONSENT_TYPES = [
  ["none", "No consent recorded"],
  ["implied", "Implied (inquiry or purchase)"],
  ["express", "Express (opted in)"],
  ["unsubscribed", "Unsubscribed / opted out"],
];

export const DEFAULT_CRM_SETTINGS = {
  probabilities: defaultProbabilities(),
  margin_warning_pct: 30,
  target_margin_pct: 55,
  vip_lifetime_value: 1500,
  staff_view_all: false,
  staff_can_export: false,
  auto_enroll_webform: true,
  webform_owner_id: null,
  occasion_reminders: true,
  occasion_lead_days: 10,
};
