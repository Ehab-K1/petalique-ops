"use client";

/*
 * "Scan a card": photograph a business card, have it read into a new lead,
 * and keep the photo on the record. Works without the AI key too — the
 * photo is still attached so the details can be typed in while looking at it.
 */
import { useRef, useState } from "react";
import { toast } from "../client";
import { prepareImage } from "../Photos";
import { IconScan } from "../icons";

export default function ScanCard({ onResult, className = "btn btn-ghost btn-sm" }) {
  const ref = useRef(null);
  const [busy, setBusy] = useState(false);

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const prepared = await prepareImage(file, { max: 2000, quality: 0.86 });
      const pending = [{ key: Math.random().toString(36).slice(2), kind: "card", prepared, caption: "Business card" }];
      const res = await fetch("/api/scan-card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: prepared.data }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        if (d.warning) toast(d.warning, "err");
        else toast("Card read — check the details, then save");
        onResult({ fields: d.fields, pending });
      } else {
        toast(d.error || "Couldn't read the card — type the details in instead", "err");
        onResult({ fields: null, pending });
      }
    } catch (err) {
      toast(err.message || "Couldn't open that photo", "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <input ref={ref} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />
      <button type="button" className={className} onClick={() => ref.current?.click()} disabled={busy}
        title="Photograph a business card to start a lead from it">
        <IconScan size={14} /> {busy ? "Reading card…" : "Scan a card"}
      </button>
    </>
  );
}

/* Turn scan results into the LeadForm's initial values. */
export function fieldsToForm(kind, fields, blank) {
  const f = { ...blank };
  if (!fields) return f;
  if (kind === "b2b") {
    f.name = fields.company || "";
    f.industry = fields.industry || "";
    f.website = fields.website || "";
    f.phone = fields.company_phone || "";
    f.address = fields.address || "";
    f.city = fields.city || "";
    f.instagram = fields.instagram || "";
    f.linkedin = "";
    f.lead_source = "Walk-in";
    f.contact = {
      ...blank.contact,
      name: fields.contact?.name || "",
      title: fields.contact?.title || "",
      email: fields.contact?.email || "",
      phone: fields.contact?.phone || "",
      linkedin: fields.contact?.linkedin || "",
    };
  } else {
    f.name = fields.contact?.name || "";
    f.email = fields.contact?.email || "";
    f.phone = fields.contact?.phone || fields.company_phone || "";
    f.instagram = fields.instagram || "";
  }
  f.notes = [fields.contact?.title && fields.company && kind === "b2c" ? `${fields.contact.title}, ${fields.company}` : "", "From a business card."]
    .filter(Boolean).join(" ");
  return f;
}
