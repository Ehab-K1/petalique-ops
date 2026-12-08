/* Date helpers that are safe for Postgres DATE values (Date objects in server
 * components, ISO strings in client props). All math is done on YYYY-MM-DD in
 * UTC so a date never shifts across a time-zone boundary. */

export function isoDate(d) {
  if (!d) return "";
  if (d instanceof Date) {
    if (isNaN(d.getTime())) return "";
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  }
  const s = String(d);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : "";
}

/* "Today" in the studio's time zone (Mississauga), not the server's (UTC on Vercel). */
export function todayISO(tz = "America/Toronto") {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function parse(iso) {
  const [y, m, d] = isoDate(iso).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function addDays(iso, n) {
  const d = parse(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDate(d);
}

export function isWeekend(iso) {
  const w = parse(iso).getUTCDay();
  return w === 0 || w === 6;
}

/* Advance n business days (Mon–Fri). n = 0 rolls a weekend forward to Monday. */
export function addBusinessDays(iso, n) {
  let cur = isoDate(iso);
  while (isWeekend(cur)) cur = addDays(cur, 1);
  let left = n;
  while (left > 0) {
    cur = addDays(cur, 1);
    if (!isWeekend(cur)) left--;
  }
  return cur;
}

/* Cadence "Day N" → calendar date. Day 1 is the start date. */
export function cadenceDue(startISO, day, businessDays) {
  const offset = Math.max(0, (Number(day) || 1) - 1);
  return businessDays ? addBusinessDays(startISO, offset) : addDays(startISO, offset);
}

export function daysBetween(aISO, bISO) {
  return Math.round((parse(bISO) - parse(aISO)) / 86400000);
}

/* Mother's Day in Canada: second Sunday of May. */
export function mothersDay(year) {
  const d = new Date(Date.UTC(year, 4, 1));
  const firstSun = (7 - d.getUTCDay()) % 7;
  return isoDate(new Date(Date.UTC(year, 4, 1 + firstSun + 7)));
}

/* Next calendar occurrence of a month-day ("MM-DD" or a full date) on/after `fromISO`. */
export function nextOccurrence(md, fromISO) {
  const s = String(md || "").trim();
  const m = s.match(/(\d{1,2})-(\d{1,2})$/);
  if (!m) return "";
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  const year = Number(fromISO.slice(0, 4));
  for (const y of [year, year + 1]) {
    const cand = isoDate(new Date(Date.UTC(y, month - 1, day)));
    if (cand >= fromISO) return cand;
  }
  return "";
}

/* Period bounds for dashboards: returns [startISO, endISOExclusive]. */
export function periodRange(period, todayStr) {
  const t = todayStr || todayISO();
  const [y, m] = t.split("-").map(Number);
  if (period === "daily") return [t, addDays(t, 1)];
  if (period === "weekly") {
    const dow = parse(t).getUTCDay(); // week starts Monday
    const start = addDays(t, -((dow + 6) % 7));
    return [start, addDays(start, 7)];
  }
  if (period === "quarterly") {
    const qm = Math.floor((m - 1) / 3) * 3;
    const start = isoDate(new Date(Date.UTC(y, qm, 1)));
    return [start, isoDate(new Date(Date.UTC(y, qm + 3, 1)))];
  }
  if (period === "yearly") return [`${y}-01-01`, `${y + 1}-01-01`];
  // monthly (default)
  return [isoDate(new Date(Date.UTC(y, m - 1, 1))), isoDate(new Date(Date.UTC(y, m, 1)))];
}

function tzOffsetMs(instantMs, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(instantMs)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - instantMs;
}

/* The instant a studio-local calendar day starts, as an ISO timestamp — for
 * comparing timestamptz columns (created_at, won_at…) against local dates.
 * The database runs in UTC; without this a "month" would start at 7–8pm. */
export function zonedStart(iso, tz = "America/Toronto") {
  const [y, m, d] = isoDate(iso).split("-").map(Number);
  const off = tzOffsetMs(Date.UTC(y, m - 1, d, 5), tz); // ~local midnight, before any 2am DST switch
  return new Date(Date.UTC(y, m - 1, d) - off).toISOString();
}

/* "Dec 20" for any DATE value (Date object from Postgres or ISO string). */
export function shortDate(d) {
  const iso = isoDate(d);
  if (!iso) return "—";
  const [y, m, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
}
