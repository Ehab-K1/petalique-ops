import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/* A photo shared by link (delivery proof, quote photos, the sign-in photo). No login. */
export async function GET(request, ctx) {
  const { token } = await ctx.params;
  if (!token || !/^[A-Za-z0-9_-]{16,64}$/.test(token)) return new Response("Not found", { status: 404 });
  const thumb = new URL(request.url).searchParams.get("v") === "thumb";
  const sql = await db();
  const rows = thumb
    ? await sql`SELECT CASE WHEN thumb IS NULL THEN mime ELSE 'image/jpeg' END AS mime, COALESCE(thumb, data) AS data
        FROM media WHERE token = ${token} AND deleted_at IS NULL`
    : await sql`SELECT mime, data FROM media WHERE token = ${token} AND deleted_at IS NULL`;
  const m = rows[0];
  if (!m) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(m.data, "base64"), {
    headers: {
      "Content-Type": m.mime,
      // kept out of shared caches, so a deleted photo stops being served straight away
      "Cache-Control": "private, max-age=3600",
      "Content-Disposition": "inline",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
