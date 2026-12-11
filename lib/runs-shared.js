/*
 * Delivery runs: the parts the studio's page, the courier's page and the tests
 * share. No database here.
 */

/* the area a Canadian address is in: its postal code's first three characters (L5B) */
export function postalArea(address) {
  const m = String(address || "").toUpperCase().match(/\b([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])\s?-?\d[ABCEGHJ-NPRSTV-Z]\d\b/);
  return m ? m[1] : "";
}

/* the town in an address like "1 Square One Dr, Mississauga, ON L5B 2C9" */
export function townOf(address) {
  const parts = String(address || "").split(",").map((p) => p.trim()).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i].replace(/\b(ON|Ontario|Canada)\b/gi, "").replace(/\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b/gi, "").trim();
    if (p && !/^\d/.test(p) && !/\d{2,}/.test(p) && i > 0) return p;
  }
  return "";
}

const WINDOW_WORDS = [
  [/morning|\bam\b|a\.m\./i, "Morning", 1],
  [/afternoon|midday|noon/i, "Afternoon", 2],
  [/evening|night|\bpm\b|p\.m\./i, "Evening", 3],
];

/*
 * When a stop should be reached: a set time ("14:30") or a window from the store
 * ("Delivery window: morning"). rank sorts a run: earliest first, no time last.
 */
export function windowOf(order) {
  const t = String(order?.delivery_time || "").trim();
  const hm = t.match(/^(\d{1,2}):(\d{2})/);
  if (hm) {
    const h = Number(hm[1]);
    const label = new Date(Date.UTC(2000, 0, 1, h, Number(hm[2]))).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
    return { label, rank: h * 60 + Number(hm[2]) };
  }
  const fromNotes = (String(order?.notes || "").match(/Delivery window:\s*([^\n]+)/i) || [])[1] || t;
  for (const [re, label, i] of WINDOW_WORDS) if (re.test(fromNotes)) return { label, rank: i * 400 };
  return { label: fromNotes ? fromNotes.slice(0, 40) : "", rank: 5000 };
}

/* the order a run's stops start in: by time, then area, then address */
export function sortStops(orders) {
  return [...orders].sort((a, b) => {
    const wa = windowOf(a).rank;
    const wb = windowOf(b).rank;
    if (wa !== wb) return wa - wb;
    const pa = postalArea(a.address) || "ZZZ";
    const pb = postalArea(b.address) || "ZZZ";
    if (pa !== pb) return pa < pb ? -1 : 1;
    return String(a.address || "").localeCompare(String(b.address || ""));
  });
}

/* deliveries grouped by area, for planning */
export function groupByArea(orders) {
  const groups = new Map();
  for (const o of sortStops(orders)) {
    const key = postalArea(o.address) || "";
    if (!groups.has(key)) groups.set(key, { area: key, town: townOf(o.address), orders: [] });
    const g = groups.get(key);
    if (!g.town) g.town = townOf(o.address);
    g.orders.push(o);
  }
  return [...groups.values()].sort((a, b) => (a.area || "ZZZ").localeCompare(b.area || "ZZZ"));
}

export const mapsSearchUrl = (address) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(String(address || "").trim())}`;

/*
 * Directions through the stops in order. Google Maps takes nine stops between the
 * start and the end, so a long run opens its next ten; with no start it starts
 * from where the phone is.
 */
export function mapsRouteUrl(addresses, origin = "") {
  const list = addresses.map((a) => String(a || "").trim()).filter(Boolean).slice(0, 10);
  if (!list.length) return "";
  const dest = list[list.length - 1];
  const via = list.slice(0, -1);
  const params = new URLSearchParams({ api: "1", destination: dest, travelmode: "driving" });
  if (origin) params.set("origin", origin);
  if (via.length) params.set("waypoints", via.join("|"));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export const telHref = (phone) => {
  const d = String(phone || "").replace(/[^\d+]/g, "");
  return d.length >= 7 ? `tel:${d}` : "";
};

export const FAIL_REASONS = [
  ["no_answer", "No one home"],
  ["access", "Couldn't get in (buzzer, gate, front desk)"],
  ["address", "Wrong or incomplete address"],
  ["refused", "Refused"],
  ["other", "Something else"],
];
export const reasonLabel = (k) => (FAIL_REASONS.find(([v]) => v === k) || [null, "Couldn't deliver"])[1];
