import { getSessionUser } from "@/lib/auth";
import { db, getCrmSettings } from "@/lib/db";
import { getAppPerms } from "@/lib/app-perms";
import { canSeeMedia } from "@/lib/media";

export const dynamic = "force-dynamic";

/* The photo itself, for signed-in people. ?v=thumb for the small version, ?download=1 to save it. */
export async function GET(request, ctx) {
  const user = await getSessionUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const { id: raw } = await ctx.params;
  const id = parseInt(raw, 10);
  if (!Number.isFinite(id)) return new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  const thumb = url.searchParams.get("v") === "thumb";
  const sql = await db();
  const rows = thumb
    ? await sql`SELECT id, entity, entity_id, kind, 'image/jpeg' AS mime, COALESCE(thumb, data) AS data, thumb IS NULL AS fallback, mime AS full_mime
        FROM media WHERE id = ${id} AND deleted_at IS NULL`
    : await sql`SELECT id, entity, entity_id, kind, mime, data, false AS fallback, mime AS full_mime
        FROM media WHERE id = ${id} AND deleted_at IS NULL`;
  const m = rows[0];
  if (!m) return new Response("Not found", { status: 404 });
  const crm = await getCrmSettings(sql);
  const perms = await getAppPerms(sql);
  if (!(await canSeeMedia(sql, user, { crm, perms }, m.entity, m.entity_id))) {
    return new Response("Forbidden", { status: 403 });
  }
  const mime = m.fallback ? m.full_mime : m.mime;
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  const headers = {
    "Content-Type": mime,
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  };
  if (url.searchParams.get("download")) {
    headers["Content-Disposition"] = `attachment; filename="${m.entity}-${m.entity_id || "brand"}-${m.kind}-${m.id}.${ext}"`;
  }
  return new Response(Buffer.from(m.data, "base64"), { headers });
}
