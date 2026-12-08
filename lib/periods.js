/*
 * Reporting periods, worked out in the studio's own calendar (Toronto).
 * Every period is a half-open range [from, to) of YYYY-MM-DD dates.
 */
import { addDays, todayISO } from "./dates.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/* The period picker: a unit plus any date inside it ("at"). */
export const UNITS = [
  ["month", "Month"],
  ["quarter", "Quarter"],
  ["year", "Year"],
  ["rolling", "Last 12 months"],
  ["custom", "Custom"],
];

export const RANGES = [
  ["this_month", "This month"],
  ["last_month", "Last month"],
  ["this_quarter", "This quarter"],
  ["last_quarter", "Last quarter"],
  ["this_year", "This year"],
  ["last_year", "Last year"],
  ["last_90", "Last 90 days"],
  ["last_365", "Last 12 months"],
  ["custom", "Custom dates"],
];

export const COMPARES = [
  ["previous", "the period before"],
  ["last_year", "the same time last year"],
  ["none", "nothing"],
];

const pad = (n) => String(n).padStart(2, "0");
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const parts = (iso) => iso.split("-").map(Number);
const valid = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && !isNaN(Date.parse(`${s}T00:00:00Z`));

function monthStart(y, m) {
  // m is 1-based and may overflow/underflow
  const d = new Date(Date.UTC(y, m - 1, 1));
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

export function shiftYears(iso, n) {
  const [y, m, d] = parts(iso);
  const last = new Date(Date.UTC(y + n, m, 0)).getUTCDate();
  return ymd(y + n, m, Math.min(d, last));
}

export function daysIn(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

export function fmtDay(iso, withYear = false) {
  const [y, m, d] = parts(iso);
  return `${MONTHS[m - 1]} ${d}${withYear ? `, ${y}` : ""}`;
}

/* A readable name for any range: "December 2026", "Q3 2026", "2026", "Mar 4 – Apr 18, 2026" */
export function labelFor(from, to) {
  const [fy, fm, fd] = parts(from);
  const last = addDays(to, -1);
  const [ly, lm, ld] = parts(last);
  const nextMonth = monthStart(fy, fm + 1);
  if (fd === 1 && to === nextMonth) return `${MONTHS_LONG[fm - 1]} ${fy}`;
  if (fd === 1 && (fm - 1) % 3 === 0 && to === monthStart(fy, fm + 3)) return `Q${(fm - 1) / 3 + 1} ${fy}`;
  if (fd === 1 && fm === 1 && to === ymd(fy + 1, 1, 1)) return String(fy);
  if (fy === ly) return `${fmtDay(from)} – ${fmtDay(last)}, ${ly}`;
  return `${fmtDay(from, true)} – ${fmtDay(last, true)}`;
}

/* Turn URL params into a period. today is injectable for tests. */
export function resolvePeriod({ range, from, to, at } = {}, today = todayISO()) {
  // unit + anchor date: month / quarter / year containing `at`
  if (range === "month" || range === "quarter" || range === "year" || range === "rolling") {
    const anchor = valid(at) ? at : today;
    const [ay, am] = parts(anchor);
    let f;
    let t;
    if (range === "month") { f = monthStart(ay, am); t = monthStart(ay, am + 1); }
    else if (range === "quarter") { const q = Math.floor((am - 1) / 3) * 3 + 1; f = monthStart(ay, q); t = monthStart(ay, q + 3); }
    else if (range === "year") { f = ymd(ay, 1, 1); t = ymd(ay + 1, 1, 1); }
    else { t = addDays(anchor, 1); f = addDays(t, -365); }
    return finish(range, f, t, today);
  }
  const [y, m] = parts(today);
  const q0 = Math.floor((m - 1) / 3) * 3 + 1; // first month of this quarter
  let key = RANGES.some(([k]) => k === range) ? range : "this_month";
  let f;
  let t;
  switch (key) {
    case "last_month": f = monthStart(y, m - 1); t = monthStart(y, m); break;
    case "this_quarter": f = monthStart(y, q0); t = monthStart(y, q0 + 3); break;
    case "last_quarter": f = monthStart(y, q0 - 3); t = monthStart(y, q0); break;
    case "this_year": f = ymd(y, 1, 1); t = ymd(y + 1, 1, 1); break;
    case "last_year": f = ymd(y - 1, 1, 1); t = ymd(y, 1, 1); break;
    case "last_90": f = addDays(today, -89); t = addDays(today, 1); break;
    case "last_365": f = addDays(today, -364); t = addDays(today, 1); break;
    case "custom":
      if (valid(from) && valid(to) && from <= to) {
        f = from;
        t = addDays(to, 1);
        if (daysIn(f, t) > 366 * 5) f = addDays(t, -366 * 5);
        break;
      }
      key = "this_month";
    // falls through
    default: f = monthStart(y, m); t = monthStart(y, m + 1);
  }
  return finish(key, f, t, today);
}

function finish(key, f, t, today) {
  const days = daysIn(f, t);
  const unit = key === "this_month" || key === "last_month" ? "month"
    : key === "this_quarter" || key === "last_quarter" ? "quarter"
      : key === "this_year" || key === "last_year" ? "year"
        : key === "last_365" ? "rolling" : key;
  return {
    key,
    unit: ["month", "quarter", "year", "rolling"].includes(unit) ? unit : "custom",
    from: f,
    to: t,
    last: addDays(t, -1),
    days,
    label: key === "rolling" || key === "last_365" ? `12 months to ${fmtDay(addDays(t, -1), true)}` : labelFor(f, t),
    granularity: days <= 35 ? "day" : days <= 120 ? "week" : "month",
    // a period still running: today sits inside it
    running: today >= f && today < t,
    future: f > today,
    today,
  };
}

/* The same unit one step earlier or later (for the ‹ › arrows); null for custom ranges */
export function stepPeriod(p, dir) {
  if (p.unit === "custom" || p.unit === "rolling") return null;
  const [y, m] = parts(p.from);
  const months = p.unit === "year" ? 12 : p.unit === "quarter" ? 3 : 1;
  return monthStart(y, m + dir * months);
}

/* A short name for comparison labels: "Nov", "Q3", "2025", "Nov 1–8" */
export function shortLabel(from, to, refYear) {
  const [fy, fm, fd] = parts(from);
  const last = addDays(to, -1);
  const [ly, lm, ld] = parts(last);
  const yr = (y) => (refYear && y !== refYear ? ` ${y}` : "");
  if (fd === 1 && to === monthStart(fy, fm + 1)) return `${MONTHS[fm - 1]}${yr(fy)}`;
  if (fd === 1 && (fm - 1) % 3 === 0 && to === monthStart(fy, fm + 3)) return `Q${(fm - 1) / 3 + 1}${yr(fy)}`;
  if (fd === 1 && fm === 1 && to === ymd(fy + 1, 1, 1)) return String(fy);
  if (fy === ly && fm === lm) return `${MONTHS[fm - 1]} ${fd}–${ld}${yr(fy)}`;
  return `${fmtDay(from)} – ${fmtDay(last)}${yr(ly)}`;
}

/*
 * The period to compare with. While the current period is still running, the
 * comparison is cut to the same number of days ("Dec 1–8 vs Nov 1–8"), so a
 * half-finished month is never measured against a whole one. `fullTo` keeps
 * the whole comparison period for charts.
 */
export function comparePeriod(p, mode = "previous") {
  if (mode === "none") return null;
  let from;
  let fullTo;
  if (mode === "last_year") {
    from = shiftYears(p.from, -1);
    fullTo = shiftYears(p.to, -1);
  } else {
    // the same length immediately before; whole months/quarters/years line up with the one before
    const [fy, fm, fd] = parts(p.from);
    const [ty, tm, td] = parts(p.to);
    if (fd === 1 && td === 1) {
      const months = (ty - fy) * 12 + (tm - fm);
      from = monthStart(fy, fm - months);
    } else {
      from = addDays(p.from, -p.days);
    }
    fullTo = p.from;
  }
  let to = fullTo;
  let partial = false;
  if (p.running && p.today >= p.from) {
    const elapsed = daysIn(p.from, addDays(p.today, 1));
    const cut = addDays(from, elapsed);
    if (cut < fullTo) { to = cut; partial = true; }
  }
  const refYear = parts(p.from)[0];
  return {
    from,
    to,
    fullTo,
    partial,
    last: addDays(to, -1),
    label: labelFor(from, to),
    fullLabel: labelFor(from, fullTo),
    short: shortLabel(from, to, refYear),
  };
}

/* Chart buckets across a period */
export function bucketsFor(p) {
  const out = [];
  if (p.granularity === "day") {
    for (let d = p.from; d < p.to; d = addDays(d, 1)) {
      const [, , dd] = parts(d);
      out.push({ key: d, label: String(dd), long: fmtDay(d), from: d, to: addDays(d, 1) });
    }
  } else if (p.granularity === "week") {
    // weeks start on Monday
    let start = p.from;
    const dow = new Date(`${start}T00:00:00Z`).getUTCDay();
    start = addDays(start, -((dow + 6) % 7));
    for (let d = start; d < p.to; d = addDays(d, 7)) {
      const s = d < p.from ? p.from : d;
      out.push({ key: d, label: fmtDay(s), long: `Week of ${fmtDay(s)}`, from: s, to: addDays(d, 7) > p.to ? p.to : addDays(d, 7) });
    }
  } else {
    const [fy, fm] = parts(p.from);
    for (let i = 0; ; i++) {
      const s = monthStart(fy, fm + i);
      if (s >= p.to) break;
      const [sy, sm] = parts(s);
      out.push({ key: s.slice(0, 7), label: MONTHS[sm - 1], long: `${MONTHS_LONG[sm - 1]} ${sy}`, from: s, to: monthStart(sy, sm + 1) });
    }
  }
  return out;
}

/* Which bucket a day falls in (matches bucketsFor) */
export function bucketKey(dayISO, granularity) {
  if (granularity === "day") return dayISO;
  if (granularity === "month") return dayISO.slice(0, 7);
  const dow = new Date(`${dayISO}T00:00:00Z`).getUTCDay();
  return addDays(dayISO, -((dow + 6) % 7));
}

/* Months covered by a period, for P&L columns */
export function monthsIn(p) {
  const out = [];
  const [fy, fm] = parts(p.from);
  for (let i = 0; i < 60; i++) {
    const s = monthStart(fy, fm + i);
    if (s >= p.to) break;
    const [sy, sm] = parts(s);
    // "Dec 2026" on the first column and every January; later months just "Feb"
    out.push({ key: s.slice(0, 7), label: `${MONTHS[sm - 1]}${sm === 1 || i === 0 ? ` ${sy}` : ""}` });
  }
  return out;
}

export function pctChange(cur, prev) {
  const c = Number(cur) || 0;
  const p = Number(prev) || 0;
  if (Math.abs(p) < 0.005) return c > 0.005 ? null : 0;
  return ((c - p) / Math.abs(p)) * 100;
}
