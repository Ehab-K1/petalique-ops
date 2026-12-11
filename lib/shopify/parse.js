/*
 * Reading an order from the online store (a Shopify "orders/…" notification) into
 * the shape of an order on the board. Pure functions, no database, so every rule
 * here is unit-tested.
 *
 * Where things come from on the Pétalique store:
 *   - the date: a product's own date field (its label is the product's "Date label",
 *     e.g. "Pickup or delivery date" or "Wedding date"), or, for Valentine's
 *     pieces, the size option itself ("Sat 13 Feb", "Sun 14 Feb, morning")
 *   - the card message: the "Card message" field on the product page
 *   - pickup or delivery: the checkout's shipping line, or no shipping address
 */
import crypto from "node:crypto";

export const STORE_TZ = "America/Toronto";

/* Shopify signs each notification: base64(HMAC-SHA256(raw body, signing key)). */
export function verifyShopifyHmac(rawBody, header, secret) {
  if (!secret || !header) return false;
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
  const digest = crypto.createHmac("sha256", String(secret)).update(body).digest("base64");
  const a = Buffer.from(digest);
  const b = Buffer.from(String(header).trim());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function signShopifyBody(rawBody, secret) {
  return crypto.createHmac("sha256", String(secret)).update(Buffer.from(String(rawBody), "utf8")).digest("base64");
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const WEEKDAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

const pad = (n) => String(n).padStart(2, "0");
function validISO(y, m, d) {
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return !isNaN(t.getTime()) && t.getUTCMonth() + 1 === m && t.getUTCDate() === d ? iso : "";
}
function addDaysISO(iso, n) {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
const weekdayOf = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/* The calendar day of a timestamp in the studio's time zone. */
export function zonedDay(ts, tz = STORE_TZ) {
  const t = new Date(ts || Date.now());
  if (isNaN(t.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

/*
 * A date written in words, e.g. "Sat 13 Feb", "Sun 14 Feb, morning", "Feb 13",
 * "13 February 2027" or "2027-02-13". Without a year, the first one on or after a
 * couple of days before `fromISO` (the day the order was placed); a weekday in the
 * text picks between this year and next. Empty when there's no clear date.
 */
export function dateFromText(text, fromISO) {
  const s = String(text || "");
  const iso = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return validISO(+iso[1], +iso[2], +iso[3]);
  let day, month, year;
  let m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:,?\s+(\d{4}))?/i);
  if (m) { day = +m[1]; month = MONTHS[m[2].toLowerCase()]; year = m[3] ? +m[3] : 0; }
  else {
    m = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4}))?/i);
    if (!m) return "";
    month = MONTHS[m[1].toLowerCase()]; day = +m[2]; year = m[3] ? +m[3] : 0;
  }
  if (!month || day < 1 || day > 31) return "";
  if (year) return validISO(year, month, day);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(fromISO || "") ? fromISO : new Date().toISOString().slice(0, 10);
  const wd = (s.match(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i) || [])[1];
  const floor = addDaysISO(from, -2);
  const y0 = +from.slice(0, 4);
  const options = [y0 - 1, y0, y0 + 1].map((y) => validISO(y, month, day)).filter((c) => c && c >= floor);
  if (wd) {
    const want = WEEKDAYS[wd.toLowerCase().slice(0, 3)];
    const hit = options.find((c) => weekdayOf(c) === want);
    if (hit) return hit;
  }
  return options[0] || "";
}

/* What comes after the date in a size option: "Sun 14 Feb, morning" → "morning". */
export function windowFromText(text) {
  const after = String(text || "").split(",").slice(1).join(",").trim();
  return after.slice(0, 60);
}

export const DATE_RULES = {
  same: "The delivery or pickup day",
  thursday_before: "The Thursday before",
  friday_before: "The Friday before",
  day_before: "The day before",
  two_days_before: "Two days before",
};
export const DEFAULT_DATE_RULES = { "wedding date": "thursday_before" };

/* When the work leaves the studio, from the date a client picked and the rule for its field. */
export function applyDateRule(iso, rule) {
  if (!iso) return "";
  const back = (target) => {
    let d = (weekdayOf(iso) - target + 7) % 7;
    if (d === 0) d = 7;
    // a week early is too early for flowers: the day before instead
    return d === 7 ? addDaysISO(iso, -1) : addDaysISO(iso, -d);
  };
  switch (rule) {
    case "thursday_before": return back(4);
    case "friday_before": return back(5);
    case "day_before": return addDaysISO(iso, -1);
    case "two_days_before": return addDaysISO(iso, -2);
    default: return iso;
  }
}

const isDeliveryLabel = (label) => /pick ?up|deliver/i.test(label) && !/first delivery/i.test(label);
const looksLikeDateField = (name) => /date|day\b|friday|saturday|sunday/i.test(name);
const CARD_FIELD = /card message|gift message|message (on|for) the card|card note/i;
const RECIPIENT_FIELD = /recipient|deliver to|for whom/i;

const cleanVariant = (v) => (!v || /^default title$/i.test(String(v).trim()) ? "" : String(v).trim());
const money2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function personName(a) {
  if (!a) return "";
  return String(a.name || [a.first_name, a.last_name].filter(Boolean).join(" ") || "").replace(/\s+/g, " ").trim();
}

function addressLine(a) {
  if (!a) return "";
  return [a.company, a.address1, a.address2, a.city, a.province_code || a.province, a.zip]
    .map((x) => String(x || "").trim()).filter(Boolean).join(", ").slice(0, 300);
}

/*
 * The store order as the board needs it. `settings` carries the studio's date rules
 * ({ "wedding date": "thursday_before" }) and the name of the card field.
 */
export function parseShopifyOrder(o, settings = {}) {
  const rules = { ...DEFAULT_DATE_RULES, ...Object.fromEntries(Object.entries(settings.dateRules || {}).map(([k, v]) => [String(k).toLowerCase(), v])) };
  const cardName = String(settings.cardField || "Card message").toLowerCase();
  const placed = zonedDay(o.processed_at || o.created_at) || zonedDay(Date.now());

  const lines = (Array.isArray(o.line_items) ? o.line_items : []).map((li) => {
    const qty = Number(li.current_quantity ?? li.quantity) || 0;
    const props = (Array.isArray(li.properties) ? li.properties : [])
      .filter((p) => p && p.name && !String(p.name).startsWith("_") && String(p.value ?? "").trim() !== "")
      .map((p) => ({ name: String(p.name).trim().slice(0, 80), value: String(p.value).trim().slice(0, 500) }));
    return {
      title: String(li.title || li.name || "").trim().slice(0, 160),
      variant: cleanVariant(li.variant_title).slice(0, 120),
      qty,
      price: money2(li.price),
      sku: String(li.sku || "").slice(0, 80),
      product_id: li.product_id ? String(li.product_id) : "",
      variant_id: li.variant_id ? String(li.variant_id) : "",
      props,
    };
  }).filter((l) => l.qty > 0 && l.title);

  // dates: a product's own date field first, then a date in its size option
  const dated = [];
  let cardMessage = "";
  let recipientFromField = "";
  let window = "";
  for (const l of lines) {
    for (const p of l.props) {
      const name = p.name.toLowerCase();
      if (!cardMessage && (name === cardName || CARD_FIELD.test(p.name))) cardMessage = p.value.slice(0, 500);
      else if (!recipientFromField && RECIPIENT_FIELD.test(p.name)) recipientFromField = p.value.slice(0, 120);
      else if (looksLikeDateField(p.name)) {
        const picked = dateFromText(p.value, placed);
        if (picked) {
          const rule = rules[name] || "same";
          dated.push({ line: l.title, label: p.name, picked, date: applyDateRule(picked, rule), rule, event: !isDeliveryLabel(p.name) });
        }
      }
    }
    if (!l.props.some((p) => looksLikeDateField(p.name)) && l.variant) {
      const picked = dateFromText(l.variant, placed);
      if (picked) {
        dated.push({ line: l.title, label: "", picked, date: picked, rule: "same", event: false });
        if (!window) window = windowFromText(l.variant);
      }
    }
  }
  for (const a of Array.isArray(o.note_attributes) ? o.note_attributes : []) {
    const name = String(a?.name || "");
    const value = String(a?.value ?? "").trim();
    if (!value) continue;
    if (!cardMessage && CARD_FIELD.test(name)) cardMessage = value.slice(0, 500);
    else if (looksLikeDateField(name) && !dated.length) {
      const picked = dateFromText(value, placed);
      if (picked) dated.push({ line: "", label: name, picked, date: picked, rule: "same", event: false });
    }
  }
  dated.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const first = dated[0] || null;
  const distinct = [...new Set(dated.map((d) => d.date))];
  const eventEntry = dated.find((d) => d.event) || null;

  const ship = o.shipping_address || null;
  const shippingLines = Array.isArray(o.shipping_lines) ? o.shipping_lines : [];
  const pos = String(o.source_name || "") === "pos";
  const pickup = pos || !ship || shippingLines.some((s) => /pick ?up/i.test(`${s?.title || ""} ${s?.code || ""}`));

  const customer = o.customer || {};
  const billing = o.billing_address || {};
  const buyerName = personName(customer) || personName(billing) || personName(ship) || String(o.email || o.contact_email || "").split("@")[0] || "Online store customer";
  const buyerEmail = String(o.email || o.contact_email || customer.email || "").trim().toLowerCase().slice(0, 200);
  const buyerPhone = String(o.phone || customer.phone || billing.phone || "").trim().slice(0, 40);
  const recipientName = (recipientFromField || (!pickup ? personName(ship) : "")).slice(0, 120);
  const recipientPhone = !pickup ? String(ship?.phone || "").trim().slice(0, 40) : "";

  const total = money2(o.current_total_price ?? o.total_price);
  const tax = money2(o.current_total_tax ?? o.total_tax);
  const original = money2(o.total_price);
  const outstanding = money2(o.total_outstanding ?? 0);
  const fs = String(o.financial_status || "").toLowerCase();
  let paid = 0;
  if (["paid", "partially_refunded", "refunded"].includes(fs)) paid = original;
  else if (fs === "partially_paid") paid = money2(Math.max(0, original - outstanding));

  const refunds = (Array.isArray(o.refunds) ? o.refunds : []).map((r) => ({
    id: String(r.id),
    at: r.processed_at || r.created_at || null,
    amount: money2((Array.isArray(r.transactions) ? r.transactions : [])
      .filter((t) => String(t.kind) === "refund" && String(t.status || "success") === "success")
      .reduce((s, t) => s + (Number(t.amount) || 0), 0)),
  })).filter((r) => r.amount > 0);

  const itemsDesc = lines.map((l) => `${l.qty}× ${l.title}${l.variant ? ` (${l.variant})` : ""}`).join(", ").slice(0, 500);
  const labels = dated.map((d) => d.label.toLowerCase()).join(" ");
  const titles = lines.map((l) => l.title.toLowerCase()).join(" ");
  const occasion = /wedding/.test(labels) || /wedding|bridal/.test(titles) ? "Wedding"
    : /mehndi|haldi/.test(labels + titles) ? "Mehndi"
    : /valentine/.test(titles) ? "Valentine's Day"
    : /proposal/.test(labels + titles) ? "Proposal"
    : "";

  const checks = [];
  if (!first && !pos) checks.push("No date on the store order: set the delivery or pickup day.");
  if (distinct.length > 1) checks.push(`More than one date on this order (${distinct.join(", ")}): check each delivery.`);

  const name = String(o.name || (o.order_number ? `#${o.order_number}` : "")).slice(0, 40);
  const noteBits = [
    String(o.note || "").trim() ? `Note at checkout: ${String(o.note).trim()}` : "",
    window ? `Delivery window: ${window}` : "",
    eventEntry && eventEntry.date !== eventEntry.picked ? `${eventEntry.label}: ${eventEntry.picked}` : "",
    o.test ? "Test order from the store: delete it when you're done testing." : "",
  ].filter(Boolean);

  return {
    ref: String(o.id),
    name,
    test: !!o.test,
    pos,
    cancelled: !!o.cancelled_at,
    placed,
    financialStatus: fs,
    buyer: { name: buyerName.slice(0, 120), email: buyerEmail, phone: buyerPhone },
    recipient: { name: recipientName, phone: recipientPhone },
    address: pickup ? "" : addressLine(ship),
    fulfillment: pickup ? "pickup" : "delivery",
    date: pos ? placed : first ? first.date : placed,
    dateFound: !!first || pos,
    eventDate: eventEntry ? eventEntry.picked : "",
    dates: dated,
    window,
    cardMessage,
    lines: lines.map(({ props, ...l }) => l),
    itemsDesc,
    occasion,
    total,
    tax,
    net: money2(total - tax),
    paid,
    refunds,
    notes: noteBits.join(" · ").slice(0, 1000),
    checks,
    marketingOptin: !!(o.buyer_accepts_marketing || customer.email_marketing_consent?.state === "subscribed"),
  };
}

/* A believable order for "Add a sample store order" in Settings, marked as a test. */
export function sampleShopifyOrder({ now = new Date(), id } = {}) {
  const placed = new Date(now);
  const day = zonedDay(placed);
  // the next Valentine's Saturday-style option the store would offer: Feb 13, at least two days out
  let year = Number(day.slice(0, 4));
  if (`${year}-02-13` < addDaysISO(day, 2)) year += 1;
  const feb13 = `${year}-02-13`;
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][weekdayOf(feb13)];
  return {
    id: id || Number(`9${Date.now()}`.slice(0, 13)),
    name: "#TEST",
    test: true,
    created_at: placed.toISOString(),
    processed_at: placed.toISOString(),
    source_name: "web",
    email: "sample.buyer@example.com",
    phone: "",
    financial_status: "paid",
    // 79 + 29 + 24 + 15 delivery = 147, plus 13% HST
    total_price: "166.11",
    current_total_price: "166.11",
    total_tax: "19.11",
    current_total_tax: "19.11",
    total_outstanding: "0.00",
    buyer_accepts_marketing: false,
    note: "",
    customer: { first_name: "Sample", last_name: "Buyer", email: "sample.buyer@example.com", phone: "" },
    billing_address: { first_name: "Sample", last_name: "Buyer", phone: "" },
    shipping_address: {
      first_name: "Amira", last_name: "Recipient", address1: "100 City Centre Dr", address2: "",
      city: "Mississauga", province_code: "ON", zip: "L5B 2C9", phone: "416-555-0100", company: "",
    },
    shipping_lines: [{ title: "Local delivery", code: "Local Delivery", price: "15.00" }],
    line_items: [
      { id: 1, title: "Valentine's Roses", variant_title: `Dozen / ${wd} 13 Feb`, quantity: 1, current_quantity: 1, price: "79.00",
        properties: [{ name: "Card message", value: "Happy Valentine's Day. Dinner is on me. — S" }], product_id: 1, variant_id: 1 },
      { id: 2, title: "Forever Rose", variant_title: "Default Title", quantity: 1, current_quantity: 1, price: "29.00", properties: [], product_id: 2, variant_id: 2 },
      { id: 3, title: "The Candle", variant_title: "Default Title", quantity: 1, current_quantity: 1, price: "24.00", properties: [], product_id: 3, variant_id: 3 },
    ],
    refunds: [],
    note_attributes: [],
  };
}
