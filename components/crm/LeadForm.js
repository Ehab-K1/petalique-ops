"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal, toast } from "../client";
import { send, Opt, Field, Dupes } from "./kit";
import Photos, { uploadPending } from "../Photos";
import { INDUSTRIES, LEAD_SOURCES, OCCASIONS, CHANNELS, CONSENT_TYPES } from "@/lib/crm-constants";

const FREQ = ["Weekly", "Every 2 weeks", "Monthly", "Per event", "Seasonal", "One-time"];

export function blankB2B() {
  return {
    name: "", industry: "", website: "", address: "", city: "", locations_count: "", phone: "", email: "",
    linkedin: "", instagram: "", existing_supplier: "", purchase_frequency: "", est_order_qty: "",
    est_monthly_budget: "", annual_potential: "", lead_source: "", owner_id: "", status: "prospect",
    lead_score: "", notes: "", next_follow_up: "",
    contact: { name: "", title: "", email: "", phone: "", linkedin: "", consent_type: "none" },
  };
}
export function blankB2C() {
  return {
    name: "", email: "", phone: "", preferred_channel: "", instagram: "", occasion: "", requested_arrangement: "",
    preferred_colours: "", budget: "", required_date: "", fulfillment_pref: "", lead_source: "",
    consent_type: "implied", owner_id: "", status: "new", notes: "", next_follow_up: "",
  };
}

/* Create or edit a B2B prospect (company + decision-maker) or a B2C lead. */
export default function LeadForm({ kind, initial, editId, users, onClose, initialPhotos }) {
  const router = useRouter();
  const [f, setF] = useState(initial || (kind === "b2b" ? blankB2B() : blankB2C()));
  const [addToPipe, setAddToPipe] = useState(true);
  const [dupes, setDupes] = useState([]);
  const [force, setForce] = useState(false);
  const [saving, setSaving] = useState(false);
  const [photos, setPhotos] = useState(initialPhotos || []);
  const timer = useRef(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setC = (k) => (e) => setF({ ...f, contact: { ...f.contact, [k]: e.target.value } });

  // live duplicate check as the key fields are typed
  const key = kind === "b2b" ? [f.name, f.website, f.contact?.email, f.contact?.phone].join("|") : [f.name, f.email, f.phone].join("|");
  useEffect(() => {
    if (editId) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const body = kind === "b2b"
        ? { company: f.name, website: f.website, email: f.contact?.email, phone: f.contact?.phone }
        : { name: f.name, email: f.email, phone: f.phone };
      if (!Object.values(body).some((v) => String(v || "").trim().length >= 3)) { setDupes([]); return; }
      const r = await send("/api/crm/dupes", "POST", body, { quiet: true });
      if (r.ok) setDupes(r.data.duplicates || []);
    }, 450);
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    const url = kind === "b2b" ? "/api/crm/accounts" : "/api/crm/contacts";
    const r = editId
      ? await send(url, "PATCH", { id: editId, edit: true, ...f })
      : await send(url, "POST", { ...f, kind, add_to_pipeline: addToPipe, force });
    setSaving(false);
    if (r.status === 409) {
      setDupes(r.data.duplicates || []);
      setForce(true);
      toast("Looks like a duplicate — check the matches, then save again to create anyway", "err");
      return;
    }
    if (r.ok) {
      if (!editId && photos.length && r.data?.id) {
        await uploadPending(kind === "b2b" ? "account" : "contact", r.data.id, photos);
      }
      toast(editId ? "Saved" : addToPipe ? "Added — and placed in the pipeline with a first task" : "Added");
      router.refresh();
      onClose(r.data);
    }
  }

  const owners = <Opt pairs={users.map((u) => [u.id, u.name])} />;

  return (
    <Modal title={editId ? "Edit" : kind === "b2b" ? "New business prospect" : "New B2C lead"} onClose={() => onClose()}>
      <form className="stack" onSubmit={submit}>
        {!editId && photos.length > 0 && (
          <div className="scan-strip">
            <Photos entity={kind === "b2b" ? "account" : "contact"} entityId={null} kinds={[["card", "Business card"]]}
              pending={photos} onPending={setPhotos} compact />
            <span className="muted">The card photo is saved with the lead. Open it to check the details against the card.</span>
          </div>
        )}
        <Dupes list={dupes} />
        {kind === "b2b" ? (
          <>
            <div className="form-section">Company</div>
            <div className="form-grid-2">
              <Field label="Company name *"><input value={f.name} onChange={set("name")} required autoFocus /></Field>
              <Field label="Industry"><select value={f.industry} onChange={set("industry")}><Opt blank="—" pairs={INDUSTRIES} /></select></Field>
              <Field label="Website"><input value={f.website} onChange={set("website")} placeholder="example.ca" /></Field>
              <Field label="Main phone"><input value={f.phone} onChange={set("phone")} /></Field>
              <Field label="Business address" wide><input value={f.address} onChange={set("address")} /></Field>
              <Field label="City"><input value={f.city} onChange={set("city")} placeholder="Mississauga" /></Field>
              <Field label="Number of locations"><input type="number" min="1" value={f.locations_count ?? ""} onChange={set("locations_count")} /></Field>
              <Field label="Instagram"><input value={f.instagram} onChange={set("instagram")} placeholder="@handle" /></Field>
              <Field label="LinkedIn (company)"><input value={f.linkedin} onChange={set("linkedin")} /></Field>
            </div>
            {!editId && (
              <>
                <div className="form-section">Decision-maker</div>
                <div className="form-grid-2">
                  <Field label="Name"><input value={f.contact.name} onChange={setC("name")} /></Field>
                  <Field label="Job title"><input value={f.contact.title} onChange={setC("title")} placeholder="Events Manager" /></Field>
                  <Field label="Business email"><input type="email" value={f.contact.email} onChange={setC("email")} /></Field>
                  <Field label="Direct phone"><input value={f.contact.phone} onChange={setC("phone")} /></Field>
                  <Field label="LinkedIn profile"><input value={f.contact.linkedin} onChange={setC("linkedin")} /></Field>
                  <Field label="Email consent (CASL)">
                    <select value={f.contact.consent_type} onChange={setC("consent_type")}><Opt pairs={CONSENT_TYPES} /></select>
                  </Field>
                </div>
              </>
            )}
            <div className="form-section">Opportunity sizing</div>
            <div className="form-grid-2">
              <Field label="Current floral supplier"><input value={f.existing_supplier} onChange={set("existing_supplier")} /></Field>
              <Field label="Purchase frequency"><select value={f.purchase_frequency} onChange={set("purchase_frequency")}><Opt blank="—" pairs={FREQ} /></select></Field>
              <Field label="Est. order quantity"><input value={f.est_order_qty} onChange={set("est_order_qty")} placeholder="e.g. 12 centrepieces / week" /></Field>
              <Field label="Est. monthly budget ($)"><input type="number" min="0" value={f.est_monthly_budget ?? ""} onChange={set("est_monthly_budget")} /></Field>
              <Field label="Annual contract potential ($)" hint="Blank = monthly budget × 12"><input type="number" min="0" value={f.annual_potential ?? ""} onChange={set("annual_potential")} /></Field>
              <Field label="Lead score (0–100)"><input type="number" min="0" max="100" value={f.lead_score ?? ""} onChange={set("lead_score")} /></Field>
            </div>
          </>
        ) : (
          <>
            <div className="form-grid-2">
              <Field label="Name *"><input value={f.name} onChange={set("name")} required autoFocus /></Field>
              <Field label="Phone"><input value={f.phone} onChange={set("phone")} /></Field>
              <Field label="Email"><input type="email" value={f.email} onChange={set("email")} /></Field>
              <Field label="Instagram"><input value={f.instagram} onChange={set("instagram")} placeholder="@handle" /></Field>
              <Field label="Preferred channel"><select value={f.preferred_channel} onChange={set("preferred_channel")}><Opt blank="—" pairs={CHANNELS} /></select></Field>
              <Field label="Occasion"><select value={f.occasion} onChange={set("occasion")}><Opt blank="—" pairs={OCCASIONS} /></select></Field>
              <Field label="Requested arrangement" wide><input value={f.requested_arrangement} onChange={set("requested_arrangement")} placeholder="e.g. Bridal bouquet + 6 bridesmaid posies + 20 gajras" /></Field>
              <Field label="Preferred colours"><input value={f.preferred_colours} onChange={set("preferred_colours")} placeholder="blush, ivory, sage" /></Field>
              <Field label="Budget ($)"><input type="number" min="0" value={f.budget ?? ""} onChange={set("budget")} /></Field>
              <Field label="Required date"><input type="date" value={f.required_date ? String(f.required_date).slice(0, 10) : ""} onChange={set("required_date")} /></Field>
              <Field label="Delivery or pickup"><select value={f.fulfillment_pref} onChange={set("fulfillment_pref")}><Opt blank="Not sure yet" pairs={[["delivery", "Delivery"], ["pickup", "Pickup"]]} /></select></Field>
              <Field label="Marketing consent (CASL)" hint="Implied consent from an inquiry lasts 6 months; from a purchase, 2 years.">
                <select value={f.consent_type} onChange={set("consent_type")}><Opt pairs={CONSENT_TYPES} /></select>
              </Field>
            </div>
          </>
        )}
        <div className="form-section">Ownership</div>
        <div className="form-grid-2">
          <Field label="Lead source"><select value={f.lead_source} onChange={set("lead_source")}><Opt blank="—" pairs={LEAD_SOURCES} /></select></Field>
          <Field label="Owner"><select value={f.owner_id || ""} onChange={set("owner_id")}><option value="">Me</option>{owners}</select></Field>
          <Field label="Next follow-up"><input type="date" value={f.next_follow_up ? String(f.next_follow_up).slice(0, 10) : ""} onChange={set("next_follow_up")} /></Field>
          <Field label="Status">
            <select value={f.status} onChange={set("status")}>
              <Opt pairs={kind === "b2b"
                ? [["prospect", "Prospect"], ["qualified", "Qualified"], ["customer", "Customer"], ["unqualified", "Unqualified"], ["churned", "Churned"]]
                : [["new", "New"], ["contacted", "Contacted"], ["qualified", "Qualified"], ["customer", "Customer"], ["nurture", "Nurture"], ["unqualified", "Unqualified"]]} />
            </select>
          </Field>
        </div>
        <Field label="Notes"><textarea rows={3} value={f.notes} onChange={set("notes")} /></Field>
        {!editId && (
          <label className="check-row">
            <input type="checkbox" checked={addToPipe} onChange={(e) => setAddToPipe(e.target.checked)} />
            <span>Add to the {kind === "b2b" ? "B2B" : "B2C"} pipeline now, with a first follow-up task</span>
          </label>
        )}
        <button className="btn" disabled={saving}>{saving ? "Saving…" : editId ? "Save" : force && dupes.length ? "Create anyway" : "Add"}</button>
      </form>
    </Modal>
  );
}
