/*
 * Small, dependency-free helpers for admin screens: "2 h ago", a full
 * studio-time stamp, and a readable device name from a browser's user agent.
 * Pure functions so they can be unit-tested and run on the server.
 */
const TZ = "America/Toronto";

export function timeAgo(ts, now = Date.now()) {
  if (!ts) return "";
  const t = new Date(ts).getTime();
  if (!Number.isFinite(t)) return "";
  const mins = Math.floor((now - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  const sameYear = new Date(t).getUTCFullYear() === new Date(now).getUTCFullYear();
  return new Date(t).toLocaleDateString("en-CA", {
    month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone: TZ,
  });
}

/* "Dec 8, 2026, 3:42 p.m." in studio time */
export function stamp(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleString("en-CA", {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ,
  });
}

/* "3:42 p.m." in studio time */
export function clock(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", timeZone: TZ });
}

/* The studio-local calendar day of a timestamp, as YYYY-MM-DD */
export function studioDay(ts) {
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: TZ })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}`;
}

/* "Chrome on Mac", "Safari on iPhone", "Firefox on Windows" — or "" when unknown */
export function deviceLabel(ua) {
  const s = String(ua || "");
  if (!s) return "";
  let browser = "";
  if (/Edg\//.test(s)) browser = "Edge";
  else if (/OPR\/|Opera/.test(s)) browser = "Opera";
  else if (/SamsungBrowser/.test(s)) browser = "Samsung Internet";
  else if (/CriOS|Chrome\//.test(s)) browser = "Chrome";
  else if (/FxiOS|Firefox\//.test(s)) browser = "Firefox";
  else if (/Safari\//.test(s)) browser = "Safari";
  else if (/curl|python|node|axios|Go-http/i.test(s)) browser = "a script";

  let os = "";
  if (/iPhone/.test(s)) os = "iPhone";
  else if (/iPad/.test(s)) os = "iPad";
  else if (/Android/.test(s)) os = "Android";
  else if (/Mac OS X|Macintosh/.test(s)) os = "Mac";
  else if (/Windows/.test(s)) os = "Windows";
  else if (/CrOS/.test(s)) os = "Chromebook";
  else if (/Linux/.test(s)) os = "Linux";

  if (browser && os) return `${browser} on ${os}`;
  return browser || os || "";
}

/* "MC" for "Maya Chen", "J" for "Jo" */
export function initials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  const first = parts[0][0] || "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}
