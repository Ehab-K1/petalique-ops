import { route, HttpError } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { getAppPerms } from "@/lib/app-perms";
import {
  MEDIA_KINDS, KIND_LABELS, MAX_THUMB_BYTES, decodeImage, newMediaToken, mediaOut,
  entityExists, canSeeMedia, listMedia,
} from "@/lib/media";
import { photoArrived } from "@/lib/email/outbox.js";

export const dynamic = "force-dynamic";

const NOUN = { order: "order", invoice: "document", expense: "expense", inventory: "stem batch", account: "business", contact: "lead" };

function article(label) {
  return /^[aeiou]/i.test(label) ? "an" : "a";
}

async function ctxFor(sql, crm, write = false) {
  return { crm, perms: await getAppPerms(sql), write };
}

/* GET /api/media?entity=order&entity_id=12 — the photos on one record (no bytes) */
export const GET = route(async ({ sql, user, crm, url }) => {
  const entity = url.searchParams.get("entity");
  const entityId = parseInt(url.searchParams.get("entity_id"), 10);
  if (!MEDIA_KINDS[entity]) throw new HttpError(400, "Unknown record type.");
  if (entity !== "brand" && !Number.isFinite(entityId)) throw new HttpError(400, "Missing record id.");
  if (!(await canSeeMedia(sql, user, await ctxFor(sql, crm), entity, entityId))) throw new HttpError(403, "You don't have access to these photos.");
  if (entity === "brand") {
    const rows = await sql`SELECT * FROM media WHERE entity = 'brand' AND deleted_at IS NULL ORDER BY created_at DESC`;
    return { items: rows.map(mediaOut) };
  }
  return { items: await listMedia(sql, entity, entityId) };
});

/* POST — add a photo (already resized in the browser) */
export const POST = route(async ({ sql, user, crm, body }) => {
  const entity = String(body.entity || "");
  const kinds = MEDIA_KINDS[entity];
  if (!kinds) throw new HttpError(400, "Photos can't be added to that kind of record.");
  const entityId = entity === "brand" ? null : parseInt(body.entity_id, 10);
  if (entity !== "brand" && !Number.isFinite(entityId)) throw new HttpError(400, "Missing record id.");
  if (entity === "brand" && user.role !== "admin") throw new HttpError(403, "Only the owner can change the brand.");
  const kind = kinds.includes(body.kind) ? body.kind : kinds[0];
  if (!(await canSeeMedia(sql, user, await ctxFor(sql, crm, true), entity, entityId))) {
    throw new HttpError(403, "You don't have access to this record.");
  }
  if (entity !== "brand" && !(await entityExists(sql, entity, entityId))) throw new HttpError(404, "That record no longer exists.");

  const img = decodeImage(body.data);
  if (!img) throw new HttpError(400, "That file isn't a photo we can read. Use a JPEG, PNG or WebP image.");
  if (img.tooBig) throw new HttpError(413, "That photo is too large. Try again — it's normally shrunk automatically.");
  let thumb = null;
  if (body.thumb) {
    const t = decodeImage(body.thumb, MAX_THUMB_BYTES);
    if (t && !t.tooBig) thumb = t.b64;
  }
  const width = Number.isFinite(Number(body.width)) ? Math.round(Number(body.width)) : null;
  const height = Number.isFinite(Number(body.height)) ? Math.round(Number(body.height)) : null;
  const caption = String(body.caption || "").trim().slice(0, 300);
  const onDoc = entity === "invoice" ? !!body.on_document : false;
  // delivery proof, quote photos and the sign-in photo are made to be seen by people without a login
  const token = kind === "delivery" || kind === "signin" || onDoc ? newMediaToken() : null;

  if (entity === "brand") {
    await sql`UPDATE media SET deleted_at = now() WHERE entity = 'brand' AND kind = ${kind} AND deleted_at IS NULL`;
  }
  const [row] = await sql`
    INSERT INTO media (entity, entity_id, kind, caption, mime, width, height, bytes, data, thumb, token, on_document, created_by, created_by_name)
    VALUES (${entity}, ${entityId}, ${kind}, ${caption}, ${img.mime}, ${width}, ${height}, ${img.bytes}, ${img.b64}, ${thumb}, ${token}, ${onDoc}, ${user.id}, ${user.name || ""})
    RETURNING id, entity, entity_id, kind, caption, width, height, bytes, token, on_document, created_by, created_by_name, created_at`;

  const label = (KIND_LABELS[kind] || "photo").toLowerCase();
  if (entity === "brand") {
    await logActivity(sql, user, "updated", "settings", null, "changed the sign-in photo");
  } else {
    const where = entity === "order" ? "" : ` to ${NOUN[entity]} #${entityId}`;
    await logActivity(sql, user, "added", entity, entityId, `added ${article(label)} ${label} photo${where}`, { media_id: row.id, kind });
    // a delivery note held for this photo goes now, with the photo in it
    if (entity === "order" && kind === "delivery") await photoArrived(sql, entityId);
  }
  return { item: mediaOut(row) };
});

/* PATCH — caption, kind, "show on the quote", or make a share link */
export const PATCH = route(async ({ sql, user, crm, body }) => {
  const id = parseInt(body.id, 10);
  if (!Number.isFinite(id)) throw new HttpError(400, "Missing photo id.");
  const [m] = await sql`SELECT * FROM media WHERE id = ${id} AND deleted_at IS NULL`;
  if (!m) throw new HttpError(404, "That photo was removed.");
  if (m.entity === "brand" && user.role !== "admin") throw new HttpError(403, "Only the owner can change the brand.");
  if (!(await canSeeMedia(sql, user, await ctxFor(sql, crm, true), m.entity, m.entity_id))) throw new HttpError(403, "You don't have access to this photo.");

  const kinds = MEDIA_KINDS[m.entity] || [];
  const kind = body.kind !== undefined && kinds.includes(body.kind) ? body.kind : m.kind;
  const caption = body.caption !== undefined ? String(body.caption || "").trim().slice(0, 300) : m.caption;
  const onDoc = body.on_document !== undefined && m.entity === "invoice" ? !!body.on_document : m.on_document;
  const wantsLink = body.share === true || onDoc || kind === "delivery";
  const token = m.token || (wantsLink ? newMediaToken() : null);
  const [row] = await sql`UPDATE media SET kind = ${kind}, caption = ${caption}, on_document = ${onDoc}, token = ${token}
    WHERE id = ${id}
    RETURNING id, entity, entity_id, kind, caption, width, height, bytes, token, on_document, created_by, created_by_name, created_at`;
  return { item: mediaOut(row) };
});

/* DELETE — soft delete; whoever added it, or an owner/manager */
export const DELETE = route(async ({ sql, user, crm, body }) => {
  const id = parseInt(body.id, 10);
  if (!Number.isFinite(id)) throw new HttpError(400, "Missing photo id.");
  const [m] = await sql`SELECT * FROM media WHERE id = ${id} AND deleted_at IS NULL`;
  if (!m) return { ok: true };
  const mine = Number(m.created_by) === Number(user.id);
  const boss = user.role === "admin" || user.role === "manager";
  if (!mine && !boss) throw new HttpError(403, "Only the person who added this photo, or a manager, can remove it.");
  if (m.entity === "brand" && user.role !== "admin") throw new HttpError(403, "Only the owner can change the brand.");
  if (!(await canSeeMedia(sql, user, await ctxFor(sql, crm, true), m.entity, m.entity_id))) throw new HttpError(403, "You don't have access to this photo.");
  await sql`UPDATE media SET deleted_at = now() WHERE id = ${id}`;
  if (m.entity === "brand") {
    await logActivity(sql, user, "updated", "settings", null, "removed the sign-in photo");
  } else {
    const label = (KIND_LABELS[m.kind] || "photo").toLowerCase();
    await logActivity(sql, user, "deleted", m.entity, m.entity_id, `removed ${article(label)} ${label} photo`, { media_id: id });
  }
  return { ok: true };
});
