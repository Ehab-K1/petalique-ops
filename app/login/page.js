import LoginForm from "@/components/LoginForm";
import { db } from "@/lib/db";
import { BRAND } from "@/lib/brand";
import { getSecurity } from "@/lib/security/policy.js";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

/* The sign-in photo is uploaded in Settings → Brand; an image set where the app is hosted is the fallback. */
export default async function LoginPage() {
  let photo = BRAND.image || "";
  let allowRemember = true;
  try {
    const sql = await db();
    const [rows, policy] = await Promise.all([
      sql`SELECT token FROM media
        WHERE entity = 'brand' AND kind = 'signin' AND deleted_at IS NULL AND token IS NOT NULL
        ORDER BY created_at DESC LIMIT 1`,
      getSecurity(sql),
    ]);
    if (rows[0]?.token) photo = `/api/public/media/${rows[0].token}`;
    allowRemember = policy.allowRemember;
  } catch { /* sign-in must work even if this lookup doesn't */ }
  return <LoginForm photo={photo} allowRemember={allowRemember} />;
}
