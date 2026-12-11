import { NextResponse } from "next/server";

/*
 * Runs before every page and API call:
 *  - blocks state-changing API calls that come from another website (CSRF)
 *  - sets a Content-Security-Policy with a fresh nonce, so only this app's own
 *    scripts run (an injected <script> is refused by the browser)
 *  - adds the protective headers that don't fit next.config.js
 */
const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const isDev = process.env.NODE_ENV !== "production";
const isPreview = process.env.VERCEL_ENV === "preview";

function sameSite(request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
  if (origin) {
    try { return new URL(origin).host === host; } catch { return false; }
  }
  // no Origin header: browsers still say where the request came from
  const site = request.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}

function csp(nonce, pathname) {
  // the public order form may be shown inside the studio's own website
  const framers = pathname === "/order" || pathname.startsWith("/order/") ? "https:" : "'none'";
  const vercelLive = isPreview ? " https://vercel.live" : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}${vercelLive}`,
    `style-src 'self' 'unsafe-inline'${vercelLive}`,
    `img-src 'self' data: blob:${vercelLive}${isPreview ? " https://vercel.com" : ""}`,
    `font-src 'self' data:${vercelLive}`,
    `connect-src 'self'${isDev ? " ws: wss:" : ""}${vercelLive}${isPreview ? " wss://ws-us3.pusher.com" : ""}`,
    `frame-src ${isPreview ? "https://vercel.live" : "'none'"}`,
    `frame-ancestors ${framers}`,
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "manifest-src 'self'",
    "worker-src 'self' blob:",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export function middleware(request) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/api/")) {
    // the daily job, Stripe's and Shopify's notifications and one-click unsubscribes from mail apps
    // come from servers, not browsers; each checks its own secret or signed link
    const serverToServer = pathname.startsWith("/api/cron/") || pathname.startsWith("/api/webhooks/")
      || pathname.startsWith("/api/public/unsubscribe/");
    if (UNSAFE.has(request.method) && !serverToServer && !sameSite(request)) {
      return NextResponse.json({ error: "Blocked: this request came from another website." }, { status: 403 });
    }
    return NextResponse.next();
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = csp(nonce, pathname);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  // lets the layout keep customer-facing pages in the light theme
  requestHeaders.set("x-pathname", pathname);
  requestHeaders.set("content-security-policy", policy);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("Content-Security-Policy", policy);
  if (!pathname.startsWith("/order")) res.headers.set("X-Frame-Options", "DENY");
  // links shared with customers and couriers (invoices, photos, unsubscribe, delivery runs) stay out of search engines and referrers
  if (pathname.startsWith("/i/") || pathname.startsWith("/p/") || pathname.startsWith("/u/") || pathname.startsWith("/r/")) {
    res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    res.headers.set("Referrer-Policy", "no-referrer");
  }
  return res;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico|icon.svg|robots.txt).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
