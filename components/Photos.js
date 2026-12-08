"use client";

/*
 * Photos on a record — orders, quotes, expenses, stem batches, leads.
 * Phone photos are resized in the browser (a 12 MP shot becomes ~250 KB)
 * before they're sent, so uploads are quick even on mobile data.
 *
 * Two modes:
 *   - entityId set: photos save straight to the record.
 *   - entityId null ("pending"): photos are held in the parent's state
 *     (pass its useState setter as onPending) and saved with uploadPending()
 *     once the record exists.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "./client";
import { firstNameOf } from "@/lib/names";

export { firstNameOf };
import {
  IconCamera, IconImage, IconShare, IconMessage, IconLink, IconDownload, IconTrash,
  IconChevronRight, IconCheck,
} from "./icons";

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

/* ---------- in-browser resize ---------- */

async function decode(file) {
  if (typeof createImageBitmap === "function") {
    for (const opts of [{ imageOrientation: "from-image" }, undefined]) {
      try {
        const bmp = await createImageBitmap(file, opts);
        return { source: bmp, w: bmp.width, h: bmp.height, release: () => bmp.close?.() };
      } catch { /* try the next way */ }
    }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.decoding = "async";
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    const heic = /hei[cf]$/i.test(file.name || "") || /hei[cf]/i.test(file.type || "");
    throw new Error(heic
      ? "This photo is in Apple's HEIC format, which this browser can't open. Take it from the phone instead, or set the camera to Most Compatible."
      : "That photo couldn't be opened. Try a JPEG or PNG.");
  }
  return { source: img, w: img.naturalWidth, h: img.naturalHeight, release: () => URL.revokeObjectURL(url) };
}

function draw(d, max, quality, mime) {
  const scale = Math.min(1, max / Math.max(d.w, d.h));
  const w = Math.max(1, Math.round(d.w * scale));
  const h = Math.max(1, Math.round(d.h * scale));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (mime === "image/jpeg") {
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, w, h);
  }
  g.imageSmoothingQuality = "high";
  g.drawImage(d.source, 0, 0, w, h);
  return { dataUrl: c.toDataURL(mime, quality), w, h };
}

export async function prepareImage(file, { max = 1600, quality = 0.8, thumb = 360, keepPng = false } = {}) {
  const looksLikeImage = /^image\//.test(file?.type || "") || /\.(jpe?g|png|webp|gif|hei[cf])$/i.test(file?.name || "");
  if (!looksLikeImage) throw new Error("That file isn't a photo.");
  const d = await decode(file);
  try {
    const mime = keepPng && file.type === "image/png" ? "image/png" : "image/jpeg";
    const full = draw(d, max, quality, mime);
    const small = draw(d, thumb, 0.72, "image/jpeg");
    return { data: full.dataUrl, thumb: small.dataUrl, width: full.w, height: full.h };
  } finally {
    d.release();
  }
}

export async function uploadPhoto(entity, entityId, kind, prepared, extra = {}) {
  const res = await fetch("/api/media", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entity, entity_id: entityId, kind, ...prepared, ...extra }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || "Couldn't save the photo. Check your connection and try again.");
  return d.item;
}

/* Save photos that were taken before their record existed. Returns how many failed. */
export async function uploadPending(entity, entityId, pending) {
  let failed = 0;
  for (const p of pending || []) {
    try {
      await uploadPhoto(entity, entityId, p.kind, p.prepared, { caption: p.caption || "", on_document: !!p.on_document });
    } catch {
      failed += 1;
    }
  }
  if (failed) toast(`${failed} photo${failed === 1 ? "" : "s"} didn't save — open the record and add ${failed === 1 ? "it" : "them"} again`, "err");
  return failed;
}

/* ---------- sharing helpers ---------- */

function smsNumber(phone) {
  const raw = String(phone || "").trim();
  const digits = raw.replace(/[^\d]/g, "");
  if (!digits) return "";
  if (raw.startsWith("+")) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits;
}

function shareText(item, share, url) {
  const first = firstNameOf(share?.name);
  const hi = first ? `Hi ${first}, ` : "Hello, ";
  const biz = share?.business || "us";
  if (item.kind === "delivery") {
    const at = item.created_at
      ? new Date(item.created_at).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" })
      : "";
    if (share?.pickup) return `${hi}thank you for picking up your order from ${biz}. Here's a photo of it: ${url}`;
    return `${hi}your flowers from ${biz} were delivered${at ? ` at ${at}` : ""}. Here's a photo: ${url}`;
  }
  return `${hi}here's a photo from ${biz}: ${url}`;
}

const thumbSrc = (it) => (it.pending ? it.prepared.thumb : `/api/media/${it.id}?v=thumb`);
const fullSrc = (it) => (it.pending ? it.prepared.data : `/api/media/${it.id}`);

/* ---------- the component ---------- */

export default function Photos({
  entity,
  entityId = null,
  kinds = [["photo", "Photos"]],
  initial,
  pending,
  onPending,
  allowDocument = false,
  share = null,
  onChange,
  cta = null,
  emptyHint,
  compact = false,
}) {
  const [items, setItems] = useState(initial || []);
  const [loading, setLoading] = useState(!initial && entityId != null);
  const [busy, setBusy] = useState([]);
  const [openKey, setOpenKey] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const libRef = useRef(null);
  const camRef = useRef(null);
  const nextKind = useRef(kinds[0][0]);
  const isPending = entityId == null;
  const itemsRef = useRef(items);

  useEffect(() => {
    if (initial) {
      itemsRef.current = initial;
      setItems(initial);
    }
  }, [initial]);

  // keep one source of truth, and tell the parent after (never during) the state update
  function commit(next, added) {
    itemsRef.current = next;
    setItems(next);
    onChange?.(next, added);
  }

  useEffect(() => {
    if (initial || isPending) return;
    let live = true;
    setLoading(true);
    fetch(`/api/media?entity=${encodeURIComponent(entity)}&entity_id=${entityId}`)
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => { if (live) { itemsRef.current = d.items || []; setItems(itemsRef.current); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity, entityId]);

  const all = useMemo(() => {
    if (isPending) return (pending || []).map((p) => ({ ...p, pending: true }));
    return items.map((m) => ({ ...m, key: `m${m.id}` }));
  }, [isPending, pending, items]);

  function pick(kind, camera = false) {
    nextKind.current = kind;
    (camera ? camRef : libRef).current?.click();
  }

  async function addFiles(files, kind = nextKind.current) {
    const list = Array.from(files || []).filter(Boolean).slice(0, 12);
    let lastAdded = null;
    for (const file of list) {
      const key = Math.random().toString(36).slice(2);
      setBusy((b) => [...b, { key, kind }]);
      try {
        const prepared = await prepareImage(file, kind === "receipt" || kind === "card"
          ? { max: 2000, quality: 0.84 }
          : kind === "signin" ? { max: 2400, quality: 0.84 } : undefined);
        if (isPending) {
          onPending?.((prev) => [...(prev || []), { key, kind, prepared, caption: "" }]);
        } else {
          const item = await uploadPhoto(entity, entityId, kind, prepared);
          lastAdded = item;
          commit([...itemsRef.current, item], item);
        }
      } catch (err) {
        toast(err.message || "Couldn't add that photo", "err");
      } finally {
        setBusy((b) => b.filter((x) => x.key !== key));
      }
    }
    if (lastAdded && share && lastAdded.kind === share.kind) setOpenKey(`m${lastAdded.id}`);
  }

  function onInput(e) {
    const files = e.target.files;
    addFiles(files);
    e.target.value = "";
  }

  function onDrop(e) {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer?.files || []).filter((f) => /^image\//.test(f.type));
    if (files.length) addFiles(files, kinds.length === 1 ? kinds[0][0] : nextKind.current);
  }

  function onPaste(e) {
    const files = Array.from(e.clipboardData?.files || []).filter((f) => /^image\//.test(f.type));
    if (files.length) {
      e.preventDefault();
      addFiles(files, kinds.length === 1 ? kinds[0][0] : nextKind.current);
    }
  }

  async function patch(item, body) {
    const res = await fetch("/api/media", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, ...body }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast(d.error || "Couldn't update the photo", "err");
      return null;
    }
    commit(itemsRef.current.map((m) => (m.id === item.id ? d.item : m)));
    return d.item;
  }

  async function remove(item) {
    if (item.pending) {
      onPending?.((prev) => (prev || []).filter((p) => p.key !== item.key));
      setOpenKey(null);
      return;
    }
    const res = await fetch("/api/media", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast(d.error || "Couldn't remove the photo", "err");
      return;
    }
    setOpenKey(null);
    commit(itemsRef.current.filter((m) => m.id !== item.id));
    toast("Photo removed");
  }

  const groups = kinds.map(([k, label]) => ({ k, label, list: all.filter((i) => i.kind === k) }));
  const strays = all.filter((i) => !kinds.some(([k]) => k === i.kind));
  if (strays.length) groups[0].list.push(...strays);
  const grouped = kinds.length > 1;
  const openIdx = all.findIndex((i) => i.key === openKey);

  return (
    <div
      className={"photos" + (compact ? " compact" : "") + (kinds.length > 1 ? " grouped" : "") + (dragOver ? " drag" : "")}
      onDragOver={(e) => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); setDragOver(true); } }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
      onPaste={onPaste}
    >
      <input ref={libRef} type="file" accept="image/*" multiple hidden onChange={onInput} />
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={onInput} />

      {cta && (
        <button type="button" className="btn photo-cta" onClick={() => pick(cta.kind, true)}>
          <IconCamera size={15} /> {cta.label}
        </button>
      )}

      <div className="photo-groups">
      {groups.map((g) => (
        <div className="photo-group" key={g.k}>
          {grouped && <div className="photo-group-head">{g.label}</div>}
          <div className="photo-row">
            {g.list.map((it) => (
              <button type="button" key={it.key} className="photo-tile" onClick={() => setOpenKey(it.key)}
                title={it.caption || KIND_LABELS[it.kind] || "Photo"}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={thumbSrc(it)} alt={it.caption || KIND_LABELS[it.kind] || "Photo"} loading="lazy" />
                {it.on_document && <span className="photo-flag">On quote</span>}
              </button>
            ))}
            {busy.filter((b) => b.kind === g.k).map((b) => (
              <div key={b.key} className="photo-tile busy" aria-label="Saving photo"><span className="photo-spin" /></div>
            ))}
            <button type="button" className="photo-add" onClick={() => pick(g.k)}
              aria-label={`Add ${grouped ? g.label.toLowerCase() : "a"} photo`}>
              <IconImage size={18} />
              <span>{g.list.length ? "Add" : grouped ? "Add" : "Add photo"}</span>
            </button>
          </div>
        </div>
      ))}
      </div>

      {!loading && all.length === 0 && emptyHint && <div className="photo-hint">{emptyHint}</div>}

      {openIdx >= 0 && (
        <Lightbox
          list={all}
          index={openIdx}
          kinds={kinds}
          allowDocument={allowDocument}
          share={share}
          onIndex={(i) => setOpenKey(all[i]?.key || null)}
          onClose={() => setOpenKey(null)}
          onPatch={patch}
          onRemove={remove}
        />
      )}
    </div>
  );
}

/* ---------- full-screen viewer ---------- */

function Lightbox({ list, index, kinds, allowDocument, share, onIndex, onClose, onPatch, onRemove }) {
  const item = list[index];
  const [caption, setCaption] = useState(item.caption || "");
  const [confirm, setConfirm] = useState(false);
  const [file, setFile] = useState(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const canNative = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const url = item.token && typeof window !== "undefined" ? `${window.location.origin}/p/${item.token}` : "";
  const forCustomer = share && item.kind === share.kind;
  const text = url ? shareText(item, share, url) : "";
  const phone = smsNumber(share?.phone);

  useEffect(() => {
    setCaption(item.caption || "");
    setConfirm(false);
    setFile(null);
  }, [item.key, item.caption]);

  // fetch the image up front so "Share" can hand the photo itself to Messages / WhatsApp
  useEffect(() => {
    if (item.pending || !canNative || !navigator.canShare) return;
    let live = true;
    fetch(`/api/media/${item.id}`)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!live || !b) return;
        const f = new File([b], `${item.kind}-${item.id}.jpg`, { type: b.type || "image/jpeg" });
        if (navigator.canShare({ files: [f] })) setFile(f);
      })
      .catch(() => {});
    return () => { live = false; };
  }, [item.id, item.pending, item.kind, canNative]);

  useEffect(() => {
    function onKey(e) {
      if (e.target?.tagName === "INPUT" || e.target?.tagName === "TEXTAREA") {
        if (e.key === "Escape") onClose();
        return;
      }
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" && index < list.length - 1) onIndex(index + 1);
      if (e.key === "ArrowLeft" && index > 0) onIndex(index - 1);
    }
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [index, list.length, onClose, onIndex]);

  async function makeLink() {
    setLinkBusy(true);
    await onPatch(item, { share: true });
    setLinkBusy(false);
  }

  async function copy(value, msg) {
    try {
      await navigator.clipboard.writeText(value);
      toast(msg);
    } catch {
      toast("Couldn't copy — press and hold the link to copy it", "err");
    }
  }

  async function nativeShare() {
    try {
      if (file) await navigator.share({ files: [file], text });
      else await navigator.share({ text, url });
    } catch (err) {
      if (err?.name !== "AbortError") copy(url, "Link copied");
    }
  }

  const who = [item.created_by_name, item.created_at && new Date(item.created_at).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })]
    .filter(Boolean).join(" · ");

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="Photo"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <button type="button" className="lightbox-x" onClick={onClose} aria-label="Close">✕</button>
      {index > 0 && (
        <button type="button" className="lightbox-nav prev" onClick={() => onIndex(index - 1)} aria-label="Previous photo">
          <IconChevronRight size={22} style={{ transform: "rotate(180deg)" }} />
        </button>
      )}
      {index < list.length - 1 && (
        <button type="button" className="lightbox-nav next" onClick={() => onIndex(index + 1)} aria-label="Next photo">
          <IconChevronRight size={22} />
        </button>
      )}
      <div className="lightbox-stage" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={fullSrc(item)} alt={item.caption || KIND_LABELS[item.kind] || "Photo"} />
      </div>
      <div className="lightbox-bar">
        <div className="lightbox-meta">
          <div className="lightbox-kind">
            {kinds.length > 1 && !item.pending ? (
              <select className="quiet" value={item.kind} onChange={(e) => onPatch(item, { kind: e.target.value })} aria-label="Photo type">
                {kinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            ) : (
              <span>{KIND_LABELS[item.kind] || "Photo"}</span>
            )}
            {list.length > 1 && <span className="muted"> · {index + 1} of {list.length}</span>}
          </div>
          {!item.pending && (
            <input className="lightbox-caption" value={caption} placeholder="Add a caption"
              onChange={(e) => setCaption(e.target.value)}
              onBlur={() => { if (caption !== (item.caption || "")) onPatch(item, { caption }); }}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
          )}
          {who && <div className="lightbox-who">Added by {who}</div>}
        </div>

        <div className="lightbox-actions">
          {forCustomer && url && phone && (
            <a className="btn btn-sm" href={`sms:${phone}?&body=${encodeURIComponent(text)}`}>
              <IconMessage size={14} /> {firstNameOf(share.name) ? `Text it to ${firstNameOf(share.name)}` : "Text the customer"}
            </a>
          )}
          {!item.pending && url && canNative && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={nativeShare}>
              <IconShare size={14} /> Share
            </button>
          )}
          {!item.pending && url && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy(forCustomer ? text : url, forCustomer ? "Message and link copied" : "Link copied")}>
              <IconLink size={14} /> {forCustomer ? "Copy message" : "Copy link"}
            </button>
          )}
          {!item.pending && !url && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={makeLink} disabled={linkBusy}>
              <IconLink size={14} /> {linkBusy ? "Making link…" : "Make a share link"}
            </button>
          )}
          {allowDocument && !item.pending && (
            <button type="button" className={"btn btn-sm " + (item.on_document ? "" : "btn-ghost")}
              onClick={() => onPatch(item, { on_document: !item.on_document })}
              title="Show this photo on the quote or invoice the customer sees">
              {item.on_document ? <><IconCheck size={14} /> On the quote</> : "Show on the quote"}
            </button>
          )}
          {!item.pending && (
            <a className="btn btn-ghost btn-sm" href={`/api/media/${item.id}?download=1`}>
              <IconDownload size={14} /> Save
            </a>
          )}
          {confirm ? (
            <span className="lightbox-confirm">
              Remove this photo?
              <button type="button" className="btn btn-sm btn-danger" onClick={() => onRemove(item)}>Remove</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirm(false)}>Keep</button>
            </span>
          ) : (
            <button type="button" className="icon-btn" onClick={() => setConfirm(true)} aria-label="Remove photo" title="Remove photo">
              <IconTrash size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* A single small preview, e.g. the receipt next to an expense. */
export function PhotoThumb({ id, alt = "", size = 34, onClick }) {
  return (
    <button type="button" className="photo-mini" style={{ width: size, height: size }} onClick={onClick} aria-label={alt || "Open photo"}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/api/media/${id}?v=thumb`} alt={alt} loading="lazy" />
    </button>
  );
}
