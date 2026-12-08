import "@fontsource-variable/bodoni-moda/opsz.css";
import "@fontsource-variable/bodoni-moda/opsz-italic.css";
import "@fontsource-variable/hanken-grotesk/index.css";
import "./theme.css";
import "./globals.css";
import { Toaster } from "@/components/client";
import { BRAND, brandStyle } from "@/lib/brand";

export const metadata = {
  title: `${BRAND.name} ${BRAND.sub} — ${BRAND.product}`,
  description: `Orders, stems, invoices and sales for ${BRAND.name} ${BRAND.sub}.`,
};

export const viewport = { themeColor: "#ece4d6" };

export default function RootLayout({ children }) {
  const override = brandStyle();
  return (
    <html lang="en">
      <body>
        {override && <style dangerouslySetInnerHTML={{ __html: override }} />}
        {children}
        <Toaster />
      </body>
    </html>
  );
}
