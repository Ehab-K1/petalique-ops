import "@fontsource-variable/bodoni-moda/opsz.css";
import "@fontsource-variable/instrument-sans/standard.css";
import "./theme.css";
import "./globals.css";
import { Toaster } from "@/components/client";
import { headers } from "next/headers";
import { BRAND, brandStyle } from "@/lib/brand";

export const metadata = {
  title: `${BRAND.name} ${BRAND.sub} — ${BRAND.product}`,
  description: `Orders, stems, invoices and sales for ${BRAND.name} ${BRAND.sub}.`,
  // the studio's back office isn't for search engines
  robots: { index: false, follow: false },
};

export const viewport = { themeColor: "#ece4d6" };

export default async function RootLayout({ children }) {
  // reading the request makes every page render per request, so each gets its own
  // script nonce from middleware.js (Content-Security-Policy)
  const nonce = (await headers()).get("x-nonce") || undefined;
  const override = brandStyle();
  return (
    <html lang="en">
      <body>
        {override && <style nonce={nonce} dangerouslySetInnerHTML={{ __html: override }} />}
        {children}
        <Toaster />
      </body>
    </html>
  );
}
