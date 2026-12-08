"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { prepareImage, uploadPhoto } from "../Photos";
import { toast } from "../client";
import { BRAND } from "@/lib/brand";
import { IconUpload } from "../icons";

/* The sign-in photo (uploaded here, kept in the database) and the white-label names (set where the app is hosted). */
export default function BrandSettings({ photo, envImage, color }) {
  const router = useRouter();
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const src = photo ? `/api/public/media/${photo.token}` : envImage || "";

  async function onFile(file) {
    if (!file) return;
    setBusy(true);
    try {
      const prepared = await prepareImage(file, { max: 2400, quality: 0.84, thumb: 480 });
      await uploadPhoto("brand", null, "signin", prepared);
      toast("Sign-in photo updated");
      router.refresh();
    } catch (e) {
      toast(e.message || "Couldn't use that photo. Try a JPEG or PNG.", "err");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function remove() {
    setBusy(true);
    const res = await fetch("/api/media", {
      method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: photo.id }),
    });
    setBusy(false);
    if (res.ok) { toast("Sign-in photo removed"); router.refresh(); }
    else toast("Couldn't remove it. Try again.", "err");
  }

  return (
    <div className="settings-split brand-split">
      <section className="card admin-card">
        <div className="card-title">
          Sign-in photo
          <span className="spacer" />
          <a className="link-green" href="/login" target="_blank" rel="noreferrer">Open the sign-in page</a>
        </div>
        <p className="muted brand-note">
          Fills the left half of the sign-in page, behind your name. Use your own work: an arrangement, the studio,
          a table you dressed. Wide photos crop best.
        </p>

        <div className="brand-stage">
          <div className={"login-art brand-art" + (src ? " has-photo" : "")}
            style={src ? { backgroundImage: `url(${src})` } : undefined} aria-hidden="true">
            <div>
              <div className="wm-name">{BRAND.name}</div>
              <div className="wm-sub">{BRAND.sub}</div>
            </div>
            <p className="wm-line">{BRAND.line}</p>
          </div>
          <div className="brand-form" aria-hidden="true">
            <span className="bf-title" />
            <span className="bf-line" />
            <span className="bf-field" />
            <span className="bf-field" />
            <span className="bf-btn" />
          </div>
        </div>

        <div className="brand-actions">
          <input ref={input} type="file" accept="image/*" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => input.current?.click()}>
            <IconUpload size={14} /> {busy ? "Working…" : photo ? "Replace photo" : "Upload a photo"}
          </button>
          {photo && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={remove}>Use the plain panel</button>}
          {photo && <span className="muted">Added {photo.added}{photo.by ? ` by ${photo.by}` : ""}</span>}
          {!photo && envImage && <span className="muted">Showing the photo set where the app is hosted.</span>}
        </div>
      </section>

      <section className="card admin-card">
        <div className="card-title">Name and colour</div>
        <dl className="kv brand-kv">
          <dt>Wordmark</dt><dd><span className="brand-word">{BRAND.name}</span> {BRAND.sub}</dd>
          <dt>App called</dt><dd>{BRAND.name} {BRAND.product}</dd>
          <dt>Sign-in line</dt><dd>{BRAND.line}</dd>
          <dt>Colour</dt>
          <dd><span className="swatch" style={{ background: color }} /> {color}</dd>
        </dl>
        <p className="admin-foot">
          These are set where the app is hosted, so a copy of this software can carry another studio's name and colour
          without touching the code: <code>NEXT_PUBLIC_BRAND_NAME</code>, <code>_SUB</code>, <code>_PRODUCT</code>,{" "}
          <code>_LINE</code> and <code>_COLOR</code> in Vercel, then redeploy. Invoices and the order form use the
          business name from the Business tab.
        </p>
      </section>
    </div>
  );
}
