import LoginForm from "@/components/LoginForm";
import { db } from "@/lib/db";
import { BRAND } from "@/lib/brand";

export const dynamic = "force-dynamic";

/* The sign-in photo is uploaded in Settings → Brand; an image set where the app is hosted is the fallback. */
export default async function LoginPage() {
  let photo = BRAND.image || "";
  try {
    const sql = await db();
    const rows = await sql`SELECT token FROM media
      WHERE entity = 'brand' AND kind = 'signin' AND deleted_at IS NULL AND token IS NOT NULL
      ORDER BY created_at DESC LIMIT 1`;
    if (rows[0]?.token) photo = `/api/public/media/${rows[0].token}`;
  } catch { /* sign-in must work even if this lookup doesn't */ }
  return <LoginForm photo={photo} />;
}
