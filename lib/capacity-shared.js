/*
 * How much the studio can take on: rentals (how many of each piece it owns and
 * the days a booking keeps it away) and date limits ("10 wedding boxes a day",
 * "4 full-service weddings a month"). Pure rules shared by the pages, the API
 * and the tests; no database here.
 */
import { isoDate } from "./dates.js";

const DAY = 86400000;
const toDate = (iso) => new Date(`${iso}T00:00:00Z`);
const toISO = (d) => d.toISOString().slice(0, 10);
export const shiftDays = (iso, n) => toISO(new Date(toDate(iso).getTime() + n * DAY));

/* the days a rental is away: set-up days before the event, back after */
export function rentalWindow(dateISO, item) {
  const d = isoDate(dateISO);
  if (!d) return null;
  return { start: shiftDays(d, -Math.max(0, Number(item?.days_before) || 0)), end: shiftDays(d, Math.max(0, Number(item?.days_after) || 0)) };
}

export const overlaps = (a, b) => a.start <= b.end && b.start <= a.end;

/* a rental line on a quote or invoice: which piece, how many, for which day */
export function rentalLines(items, fallbackDate = "") {
  return (Array.isArray(items) ? items : [])
    .map((it, i) => ({
      key: String(i),
      rental_id: parseInt(it?.rental_id, 10) || 0,
      qty: Math.max(0, Math.round(Number(it?.qty) || 0)),
      date: isoDate(it?.rental_date) || isoDate(fallbackDate) || "",
      name: String(it?.name || ""),
    }))
    .filter((l) => l.rental_id > 0 && l.qty > 0);
}

/* ---------- date limits ---------- */

export const PERIODS = [
  ["day", "a day"],
  ["weekend", "a weekend (Fri–Sun)"],
  ["week", "a week (Mon–Sun)"],
  ["month", "a month"],
];
export const COUNTS = [
  ["items", "pieces"],
  ["events", "orders"],
];

export function cleanLimits(list) {
  return (Array.isArray(list) ? list : [])
    .map((r, i) => ({
      id: String(r?.id || `l${i + 1}`).replace(/[^\w-]/g, "").slice(0, 20) || `l${i + 1}`,
      label: String(r?.label || "").replace(/\s+/g, " ").trim().slice(0, 60),
      counts: r?.counts === "events" ? "events" : "items",
      words: String(r?.words || "").replace(/\s+/g, " ").trim().slice(0, 120),
      period: PERIODS.some(([p]) => p === r?.period) ? r.period : "day",
      max: Math.min(9999, Math.round(Number(r?.max) || 0)),
    }))
    .filter((r) => r.label && r.words && r.max >= 1)
    .slice(0, 20);
}

/* which day, weekend, week or month a date falls in */
export function bucketOf(dateISO, period) {
  const d = isoDate(dateISO);
  if (!d) return null;
  const t = toDate(d);
  const dow = t.getUTCDay(); // 0 Sun … 6 Sat
  if (period === "day") return { key: d, start: d, end: d };
  if (period === "weekend") {
    if (dow >= 1 && dow <= 4) return null; // Mon–Thu isn't in a weekend
    const fri = shiftDays(d, dow === 0 ? -2 : -(dow - 5));
    return { key: `we:${fri}`, start: fri, end: shiftDays(fri, 2) };
  }
  if (period === "week") {
    const mon = shiftDays(d, dow === 0 ? -6 : 1 - dow);
    return { key: `wk:${mon}`, start: mon, end: shiftDays(mon, 6) };
  }
  const start = `${d.slice(0, 7)}-01`;
  const next = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1));
  return { key: `mo:${d.slice(0, 7)}`, start, end: toISO(new Date(next.getTime() - DAY)) };
}

export function bucketLabel(b, period) {
  if (!b) return "";
  const fmt = (iso, o) => toDate(iso).toLocaleDateString("en-CA", { ...o, timeZone: "UTC" });
  if (period === "day") return fmt(b.start, { weekday: "short", month: "short", day: "numeric" });
  if (period === "weekend") return `the weekend of ${fmt(b.start, { month: "short", day: "numeric" })}`;
  if (period === "week") return `the week of ${fmt(b.start, { month: "short", day: "numeric" })}`;
  return fmt(b.start, { month: "long", year: "numeric" });
}

/* "Wedding Box, bridal box" matches either, ignoring case */
export function matches(text, words) {
  const hay = String(text || "").toLowerCase();
  return String(words || "").split(",").map((w) => w.trim().toLowerCase()).filter(Boolean).some((w) => hay.includes(w));
}

/*
 * What an order puts against a limit. Orders from the store or from a quote carry
 * their lines; one typed in by hand is read from its description ("2× Wedding Box").
 */
export function orderLines(order) {
  const lines = Array.isArray(order?.lines) ? order.lines : [];
  if (lines.length) {
    return lines.map((l) => ({ text: [l.title || l.name, l.variant].filter(Boolean).join(" "), qty: Math.max(0, Number(l.qty) || 0) }));
  }
  const desc = String(order?.items_desc || order?.product_types || "");
  const parts = desc.split(/,\s*(?=\d+\s*[×x]\s)/);
  if (parts.length > 1 || /^\d+\s*[×x]\s/.test(desc)) {
    return parts.map((p) => {
      const m = p.match(/^(\d+)\s*[×x]\s*(.+)$/);
      return m ? { text: m[2], qty: Number(m[1]) } : { text: p, qty: 1 };
    });
  }
  return [{ text: [desc, order?.product_types].filter(Boolean).join(" "), qty: Math.max(1, parseInt(order?.quantity, 10) || 1) }];
}

export function unitsFor(order, rule) {
  const lines = orderLines(order);
  if (rule.counts === "events") {
    const text = [order?.occasion, order?.order_type, ...lines.map((l) => l.text)].join(" ");
    return matches(text, rule.words) ? 1 : 0;
  }
  return lines.filter((l) => matches(l.text, rule.words)).reduce((s, l) => s + l.qty, 0);
}

/* how full each rule is in each period the orders fall in */
export function usage(rules, orders) {
  const out = new Map(); // `${rule.id}|${bucket.key}` → { rule, bucket, used }
  for (const o of orders) {
    for (const r of rules) {
      const b = bucketOf(o.delivery_date, r.period);
      if (!b) continue;
      const n = unitsFor(o, r);
      if (!n) continue;
      const k = `${r.id}|${b.key}`;
      const cur = out.get(k) || { rule: r, bucket: b, used: 0 };
      cur.used += n;
      out.set(k, cur);
    }
  }
  return out;
}

/* the periods at or past a share of their limit, soonest first */
export function crowded(rules, orders, share = 0.8) {
  return [...usage(rules, orders).values()]
    .filter((u) => u.used >= Math.ceil(u.rule.max * share))
    .sort((a, b) => (a.bucket.start === b.bucket.start ? b.used / b.rule.max - a.used / a.rule.max : a.bucket.start < b.bucket.start ? -1 : 1));
}
