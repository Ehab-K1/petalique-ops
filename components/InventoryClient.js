"use client";

import { IconPlus } from "./icons";
import { MoreMenu } from "./crm/kit";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FreshMeter, fmtDate, money, localDateISO } from "./ui";
import { Modal, toast } from "./client";
import Photos, { uploadPending, PhotoThumb } from "./Photos";

const VARIETIES = [
  "Rose - Red", "Rose - White", "Rose - Pink", "Calla Lily", "Lily - Oriental",
  "Eucalyptus", "Gerbera", "Snapdragon", "Stock", "Ranunculus", "Peony", "Hydrangea",
];

const BLANK = {
  variety: "", quantity: "", unit_cost: "",
  intake_date: localDateISO(), source: "",
};

export default function InventoryClient({ batches, openOrders, photos = {}, canDelete = true }) {
  const router = useRouter();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [form, setForm] = useState(BLANK);
  const [pendingPhotos, setPendingPhotos] = useState([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function api(method, body, msg) {
    const res = await fetch("/api/inventory", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      router.refresh();
      if (msg) toast(msg);
    }
    return res;
  }

  async function submit(e) {
    e.preventDefault();
    setError("");
    setSaving(true);
    const isEdit = Boolean(editing);
    const res = await api(
      isEdit ? "PATCH" : "POST",
      isEdit ? { ...form, id: editing.id, edit: true } : form,
      isEdit ? "Batch updated" : "Added to inventory"
    );
    if (res.ok && !isEdit && pendingPhotos.length) {
      const d = await res.clone().json().catch(() => ({}));
      if (d.id) {
        await uploadPending("inventory", d.id, pendingPhotos);
        router.refresh();
      }
    }
    setSaving(false);
    if (res.ok) {
      setShowForm(false);
      setEditing(null);
      setPendingPhotos([]);
      setForm(BLANK);
    } else {
      const d = await res.json().catch(() => ({}));
      setError(d.error || "Could not save.");
    }
  }

  function startEdit(item) {
    setForm({
      variety: item.variety || "",
      quantity: item.quantity ?? "",
      unit_cost: (item.shipment_id ? item.farm_unit_cost : item.unit_cost) ?? "",
      intake_date: String(item.intake_date).slice(0, 10),
      source: item.source || "",
    });
    setEditing(item);
    setError("");
  }

  const formBody = (
    <form className="stack" onSubmit={submit}>
      <label className="field">
        <span>Variety</span>
        <input
          list="pf-varieties"
          value={form.variety}
          onChange={(e) => setForm({ ...form, variety: e.target.value })}
          placeholder="e.g. Calla Lily"
          required
        />
        <datalist id="pf-varieties">
          {VARIETIES.map((v) => <option key={v} value={v} />)}
        </datalist>
      </label>
      <div className="form-grid-2">
        <label className="field">
          <span>Quantity (stems)</span>
          <input type="number" min="0" value={form.quantity}
            onChange={(e) => setForm({ ...form, quantity: e.target.value })} required />
        </label>
        <label className="field">
          <span>{editing?.shipment_id ? "Farm price per stem" : "Cost per stem, optional"}</span>
          <input type="number" step="0.01" min="0" value={form.unit_cost}
            onChange={(e) => setForm({ ...form, unit_cost: e.target.value })} placeholder="1.20" />
          {editing?.shipment_id ? <span className="field-hint">Its shipment's freight and customs are added on top.</span> : null}
        </label>
      </div>
      <div className="form-grid-2">
        <label className="field">
          <span>Intake date</span>
          <input type="date" value={form.intake_date}
            onChange={(e) => setForm({ ...form, intake_date: e.target.value })} required />
        </label>
        <label className="field">
          <span>Source, optional</span>
          <input value={form.source}
            onChange={(e) => setForm({ ...form, source: e.target.value })}
            placeholder="Impacts Florals" />
        </label>
      </div>
      <div>
        <span className="field-label">Intake photos</span>
        <Photos
          key={editing ? `inv-b-${editing.id}` : "inv-b-new"}
          entity="inventory"
          entityId={editing ? editing.id : null}
          kinds={[["intake", "Intake"]]}
          pending={pendingPhotos}
          onPending={setPendingPhotos}
          compact
          onChange={() => router.refresh()}
          emptyHint="Photograph the box as it arrives — it's your proof if stems come in damaged and you need a supplier credit."
        />
      </div>
      {error && <div className="error-text">{error}</div>}
      <button className="btn" type="submit" disabled={saving}>
        {saving ? "Saving..." : editing ? "Save changes" : "Add to inventory"}
      </button>
    </form>
  );

  return (
    <>
      <div className="toolbar">
        <span style={{ marginLeft: "auto" }} />
        <button className={"btn btn-sm" + (showForm ? " btn-ghost" : "")} onClick={() => { setShowForm(!showForm); setEditing(null); setForm(BLANK); }}>
          {showForm ? "Close form" : <><IconPlus size={14} /> Log new stem intake</>}
        </button>
      </div>

      {showForm && !editing && (
        <div className="card" style={{ marginBottom: 14 }}>{formBody}</div>
      )}

      {editing && (
        <Modal title={`Edit batch — ${editing.variety}`} onClose={() => { setEditing(null); setForm(BLANK); router.refresh(); }}>
          {formBody}
        </Modal>
      )}

      {batches.length === 0 && !showForm && (
        <div className="empty">
          No inventory yet. Log what comes in each week so you can see what is left before ordering more.
        </div>
      )}

      {batches.length > 0 && (
        <div className="card" style={{ padding: "4px 10px" }}>
          <div className="table-wrap">
            <table className="dtable">
              <thead>
                <tr><th>Stems</th><th>Freshness</th><th className="num">On hand</th><th>Set aside for</th><th /></tr>
              </thead>
              <tbody>
                {batches.map((item) => {
                  const active = item.status === "available" || item.status === "reserved";
                  return (
                    <tr key={item.id} style={active ? undefined : { opacity: 0.6 }}>
                      <td>
                        <span className="cust-name" style={{ gap: 10 }}>
                        {photos[item.id] && (
                          <PhotoThumb id={photos[item.id].id} size={36} alt={`Intake photo of ${item.variety}`} onClick={() => startEdit(item)} />
                        )}
                        <span>
                        <span style={{ fontWeight: 650 }}>{item.variety}</span>
                        <div className="sub">
                          In {fmtDate(item.intake_date)}
                          {item.source ? `, from ${item.source}` : ""}
                          {item.unit_cost != null ? `, ${money(item.unit_cost)} a stem` : ""}
                          {item.shipment_id && item.unit_cost != null ? " landed" : ""}
                        </div>
                        </span>
                        </span>
                      </td>
                      <td>
                        {active ? <FreshMeter intakeDate={item.intake_date} />
                          : <span className="pill pill-gray">{item.status === "used" ? "Used up" : "Wasted"}</span>}
                      </td>
                      <td className="num">
                        <input type="number" min="0" defaultValue={item.quantity} aria-label={`Stems of ${item.variety} on hand`}
                          className="qty-in" disabled={!active}
                          onBlur={(e) => {
                            const v = parseInt(e.target.value, 10);
                            if (Number.isFinite(v) && v !== item.quantity) api("PATCH", { id: item.id, quantity: v }, "Quantity updated");
                          }} />
                      </td>
                      <td>
                        {active ? (
                          <select className="inline-select quiet" aria-label={`Set ${item.variety} aside for an order`} value={item.assigned_order_id || ""}
                            onChange={(e) => api("PATCH", { id: item.id, assigned_order_id: e.target.value || null }, "Assignment updated")}>
                            <option value="">Not set aside</option>
                            {openOrders.map((o) => (
                              <option key={o.id} value={o.id}>{o.customer_name}, {fmtDate(o.delivery_date)}</option>
                            ))}
                          </select>
                        ) : <span className="muted">—</span>}
                      </td>
                      <td className="num">
                        {confirmId === item.id ? (
                          <span className="row-actions">
                            <span className="error-text" style={{ marginRight: 6 }}>Delete this batch for good?</span>
                            <button className="btn btn-sm" style={{ background: "var(--rust)" }}
                              onClick={() => {
                                api("DELETE", { id: item.id }, "Batch deleted").then((res) => {
                                  if (!res.ok) res.json().then((d) => toast(d.error || "Couldn't delete that batch.", "err")).catch(() => {});
                                });
                                setConfirmId(null);
                              }}>Delete</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => setConfirmId(null)}>Keep</button>
                          </span>
                        ) : (
                          <span className="row-actions">
                            {active && <button className="btn btn-ghost btn-sm" onClick={() => api("PATCH", { id: item.id, status: "used" }, "Marked used")}>Used up</button>}
                            <MoreMenu label={`More for ${item.variety}`} items={[
                              active && { label: "Mark as waste", onClick: () => api("PATCH", { id: item.id, status: "waste" }, "Marked waste") },
                              { label: "Edit batch", onClick: () => startEdit(item) },
                              { label: photos[item.id] ? "Intake photos" : "Add an intake photo", onClick: () => startEdit(item) },
                              canDelete && { label: "Delete batch", danger: true, onClick: () => setConfirmId(item.id) },
                            ]} />
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
