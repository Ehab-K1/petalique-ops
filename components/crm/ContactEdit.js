"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal, toast } from "../client";
import { send, Opt, Field, Dupes } from "./kit";
import { CHANNELS, CONSENT_TYPES } from "@/lib/crm-constants";

/* Add or edit a decision-maker on a business account. */
export default function ContactEdit({ contact, accountId, onClose }) {
  const router = useRouter();
  const [f, setF] = useState({
    name: contact?.name || "", title: contact?.title || "", email: contact?.email || "", phone: contact?.phone || "",
    linkedin: contact?.linkedin || "", instagram: contact?.instagram || "", preferred_channel: contact?.preferred_channel || "",
    is_decision_maker: contact ? !!contact.is_decision_maker : true, is_primary: !!contact?.is_primary,
    consent_type: contact?.consent_type || "none", notes: contact?.notes || "",
  });
  const [dupes, setDupes] = useState([]);
  const [force, setForce] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  async function save(e) {
    e.preventDefault();
    const r = contact
      ? await send("/api/crm/contacts", "PATCH", { id: contact.id, edit: true, ...contact, ...f })
      : await send("/api/crm/contacts", "POST", { ...f, account_id: accountId, kind: "b2b", force });
    if (r.status === 409) { setDupes(r.data.duplicates || []); setForce(true); return; }
    if (r.ok) { toast(contact ? "Contact saved" : "Contact added"); router.refresh(); onClose(); }
  }
  return (
    <Modal title={contact ? `Edit ${contact.name}` : "Add a contact"} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <Dupes list={dupes} />
        <div className="form-grid-2">
          <Field label="Name *"><input value={f.name} onChange={set("name")} required autoFocus /></Field>
          <Field label="Job title"><input value={f.title} onChange={set("title")} /></Field>
          <Field label="Email"><input type="email" value={f.email} onChange={set("email")} /></Field>
          <Field label="Phone"><input value={f.phone} onChange={set("phone")} /></Field>
          <Field label="LinkedIn"><input value={f.linkedin} onChange={set("linkedin")} /></Field>
          <Field label="Instagram"><input value={f.instagram} onChange={set("instagram")} /></Field>
          <Field label="Preferred channel"><select value={f.preferred_channel} onChange={set("preferred_channel")}><Opt blank="—" pairs={CHANNELS} /></select></Field>
          <Field label="Email consent (CASL)"><select value={f.consent_type} onChange={set("consent_type")}><Opt pairs={CONSENT_TYPES} /></select></Field>
        </div>
        <label className="check-row"><input type="checkbox" checked={f.is_decision_maker} onChange={set("is_decision_maker")} /><span>Decision-maker (signs off on florals / budget)</span></label>
        <label className="check-row"><input type="checkbox" checked={f.is_primary} onChange={set("is_primary")} /><span>Primary contact for this account</span></label>
        <Field label="Notes"><textarea rows={2} value={f.notes} onChange={set("notes")} /></Field>
        <button className="btn">{force && dupes.length ? "Add anyway" : "Save"}</button>
      </form>
    </Modal>
  );
}
