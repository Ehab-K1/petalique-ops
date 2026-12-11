/*
 * Light / dark appearance for the studio app.
 *
 * The choice lives in a plain cookie (not a secret — it only holds "dark" or
 * "light") so the server can draw the very first paint in the right theme and
 * there is no flash of white when a page loads. Light is the default.
 *
 * Pages that customers, couriers or the public open (the order form, shared
 * invoices and quotes, delivery runs, unsubscribe links, the privacy notice)
 * always stay light: they carry the studio's brand and get printed.
 */

export const THEME_COOKIE = "pf-theme";

// the theme-color meta tag colours the phone's address bar; it matches the linen behind the sheet
export const THEME_BAR = { light: "#ece4d6", dark: "#000000" };

const PUBLIC_PREFIXES = ["/order", "/privacy", "/i/", "/p/", "/r/", "/u/"];

export function isPublicPath(pathname) {
  const p = String(pathname || "");
  return PUBLIC_PREFIXES.some((x) => (x.endsWith("/") ? p.startsWith(x) : p === x || p.startsWith(x + "/")));
}

/* "dark" only for an exact cookie value on an app page; everything else is light */
export function resolveTheme(cookieValue, pathname) {
  if (isPublicPath(pathname)) return "light";
  return cookieValue === "dark" ? "dark" : "light";
}

export function themeCookie(value, secure) {
  const v = value === "dark" ? "dark" : "light";
  return `${THEME_COOKIE}=${v}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`;
}
