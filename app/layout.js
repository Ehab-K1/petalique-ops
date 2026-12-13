import "@fontsource-variable/bodoni-moda/opsz.css";
import "@fontsource-variable/instrument-sans/standard.css";
import "./theme.css";
import "./globals.css";
import "./dark.css";
import "./motion.css";
import { Toaster } from "@/components/client";
import Effects from "@/components/Effects";
import { headers } from "next/headers";
import { BRAND, brandStyle } from "@/lib/brand";
import { THEME_BAR } from "@/lib/theme";
import { currentTheme } from "@/lib/theme-server";

export const metadata = {
  title: `${BRAND.name} ${BRAND.sub} — ${BRAND.product}`,
  description: `Orders, stems, invoices and sales for ${BRAND.name} ${BRAND.sub}.`,
  // the studio's back office isn't for search engines
  robots: { index: false, follow: false },
};

// the phone's address bar follows the chosen theme
export async function generateViewport() {
  return { themeColor: THEME_BAR[await currentTheme()] };
}

export default async function RootLayout({ children }) {
  // reading the request makes every page render per request, so each gets its own
  // script nonce from middleware.js (Content-Security-Policy)
  const nonce = (await headers()).get("x-nonce") || undefined;
  const override = brandStyle();
  const theme = await currentTheme();
  return (
    // the switch in the menu changes data-theme in the browser straight away, before the server re-renders
    <html lang="en" data-theme={theme} suppressHydrationWarning>
      <body>
        {override && <style nonce={nonce} dangerouslySetInnerHTML={{ __html: override }} />}
        {children}
        <Toaster />
        <Effects />
      </body>
    </html>
  );
}
