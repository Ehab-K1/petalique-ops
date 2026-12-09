/** @type {import('next').NextConfig} */
const securityHeaders = [
  // browsers only ever talk to the app over HTTPS
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // never guess a file's type (stops a photo being run as a script)
  { key: "X-Content-Type-Options", value: "nosniff" },
  // other sites see only the domain a visitor came from, never full links
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // the camera is used for photos; nothing else on the device is needed
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
];

const nextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
    ];
  },
};

module.exports = nextConfig;
