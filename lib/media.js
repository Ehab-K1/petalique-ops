/*
 * Photos: what can carry them, which kinds each record takes, validation of
 * uploaded image bytes, and who may see them. The bytes live in the `media`
 * table as base64 (resized in the browser first, so a phone photo is ~250 KB).
 */
import crypto from "node:crypto";
import { canTouch } from "./permissions";
import { appCan } from "./app-perms";

export const MEDIA_KINDS = {
  order: ["reference", "arrangement", "delivery"],
  invoice: ["reference"],
  expense: ["receipt"],
  inventory: ["intake"],
  account: ["card", "photo"],
  contact: ["card", "photo"],
  brand: ["signin"],
};

export const KIND_LABELS = {
  reference: "Reference",
  arrangement: "Finished piece",
  delivery: "Delivery proof",
  receipt: "Receipt",
  intake: "Intake",
  card: "Business card",
  photo: "Photo",
  signin: "Sign-in photo",
};

export const MAX_IMAGE_BYTES = 2_600_000; // after the browser resize this is generous
export const MAX_THUMB_BYTES = 220_000;

const ENTITY_TABLE = {
  order: "orders",
  invoice: "invoices",
  expense: "expenses",
  inventory: "inventory_batches",
  account: "accounts",
  contact: "contacts",
};

/* Decode base64 (with or without a data: prefix) and confirm it is a real
   JPEG, PNG or WebP by its first bytes — never trust the declared type. */
export function decodeImage(input, maxBytes = MAX_IMAGE_BYTES) {
  if (typeof input !== "string" || input.length < 32) return null;
  const clean = input.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null;
  if ((clean.length * 3) / 4 > maxBytes + 4) return { tooBig: true };
  const buf = Buffer.from(clean, "base64");
  if (buf.length > maxBytes) return { tooBig: true };
  let mime = null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) mime = "image/jpeg";
  else if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) mime = "image/png";
  else if (buf.slice(0, 4).toString("ascii") === "RIFF" && buf.slice(8, 12).toString("ascii") === "WEBP") mime = "image/webp";
  if (!mime) return null;
  return { buf, mime, b64: buf.toString("base64"), bytes: buf.length };
}

export function newMediaToken() {
  return crypto.randomBytes(18).toString("base64url");
}

export function mediaUrl(id, thumb = false) {
  return `/api/media/${id}${thumb ? "?v=thumb" : ""}`;
}
export function publicMediaUrl(token, thumb = false) {
  return `/api/public/media/${token}${thumb ? "?v=thumb" : ""}`;
}

/* Row shape the browser gets — never the bytes themselves. */
export function mediaOut(m) {
  return {
    id: m.id,
    entity: m.entity,
    entity_id: m.entity_id,
    kind: m.kind,
    caption: m.caption || "",
    width: m.width,
    height: m.height,
    bytes: m.bytes,
    token: m.token || null,
    on_document: !!m.on_document,
    created_by: m.created_by,
    created_by_name: m.created_by_name || "",
    created_at: m.created_at,
  };
}

export async function entityExists(sql, entity, id) {
  const table = ENTITY_TABLE[entity];
  if (!table) return entity === "brand";
  let rows;
  switch (table) {
    case "orders": rows = await sql`SELECT id FROM orders WHERE id = ${id}`; break;
    case "invoices": rows = await sql`SELECT id FROM invoices WHERE id = ${id}`; break;
    case "expenses": rows = await sql`SELECT id FROM expenses WHERE id = ${id}`; break;
    case "inventory_batches": rows = await sql`SELECT id FROM inventory_batches WHERE id = ${id}`; break;
    case "accounts": rows = await sql`SELECT id FROM accounts WHERE id = ${id}`; break;
    case "contacts": rows = await sql`SELECT id FROM contacts WHERE id = ${id}`; break;
    default: rows = [];
  }
  return rows.length > 0;
}

/* Can this person see (and add to) the photos of this record? */
export async function canSeeMedia(sql, user, ctx, entity, entityId) {
  if (!user) return false;
  if (entity === "brand") return user.role === "admin" || ctx?.write !== true;
  if (entity === "expense") return appCan(user, "expenses.manage", ctx?.perms);
  if (entity === "account") {
    const [r] = await sql`SELECT owner_id FROM accounts WHERE id = ${entityId}`;
    return canTouch(user, ctx?.crm || {}, r);
  }
  if (entity === "contact") {
    const [r] = await sql`SELECT owner_id FROM contacts WHERE id = ${entityId}`;
    return canTouch(user, ctx?.crm || {}, r);
  }
  return true;
}

/* Photo counts for a list page, e.g. receipts per expense: { [entity_id]: n } */
export async function mediaCounts(sql, entity, kind = null) {
  try {
    const rows = kind
      ? await sql`SELECT entity_id, COUNT(*)::int AS n FROM media
          WHERE entity = ${entity} AND kind = ${kind} AND deleted_at IS NULL GROUP BY entity_id`
      : await sql`SELECT entity_id, COUNT(*)::int AS n FROM media
          WHERE entity = ${entity} AND deleted_at IS NULL GROUP BY entity_id`;
    const out = {};
    for (const r of rows) out[r.entity_id] = r.n;
    return out;
  } catch {
    return {}; // media table not there yet
  }
}

export async function listMedia(sql, entity, entityId) {
  try {
    const rows = await sql`SELECT id, entity, entity_id, kind, caption, width, height, bytes, token, on_document,
        created_by, created_by_name, created_at
      FROM media WHERE entity = ${entity} AND entity_id = ${entityId} AND deleted_at IS NULL
      ORDER BY created_at ASC, id ASC`;
    return rows.map(mediaOut);
  } catch {
    return [];
  }
}

/* First photo per record plus how many, e.g. receipts per expense: { [entity_id]: { id, n } } */
export async function firstMedia(sql, entity, kind = null) {
  try {
    const rows = kind
      ? await sql`SELECT entity_id, MIN(id)::int AS id, COUNT(*)::int AS n FROM media
          WHERE entity = ${entity} AND kind = ${kind} AND deleted_at IS NULL GROUP BY entity_id`
      : await sql`SELECT entity_id, MIN(id)::int AS id, COUNT(*)::int AS n FROM media
          WHERE entity = ${entity} AND deleted_at IS NULL GROUP BY entity_id`;
    const out = {};
    for (const r of rows) out[r.entity_id] = { id: r.id, n: r.n };
    return out;
  } catch {
    return {};
  }
}
