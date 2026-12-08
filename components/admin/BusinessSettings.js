"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "../client";

const KEYS = ["name", "tagline", "email", "phone", "address", "hst_number", "tax_rate", "deposit_pct", "payment_terms_days", "quote_valid_days", "invoice_footer"];

/* Business profile with a live preview of the invoice header it prints on. */
export default function BusinessSettings({ business }) {
  const router = useRouter();
  const start = useMemo(() => Object.fromEntries(KEYS.map((k) => [k, business[k] ?? ""])), [business]);
  const [b, setB] = useState(start);
  const [saving, setSaving] = useState(false);
  const dirty = KEYS.some((k) => String(b[k]) !== String(start[k]));
  const set = (k) => (e) => setB({ ...b, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch("/api/settings", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business: b }),
    });
    const d = await res.json().catch(() => ({}));
    setSaving(false);
    if (res.ok) {
      toast("Saved. Invoices, quotes and the order form use the new details.");
      router.refresh();
    } else toast(d.error || "Couldn't save. Try again.", "err");
  }

  const words = String(b.name || "Your studio").trim().split(/\s+/);
  const terms = Number(b.payment_terms_days) || 0;
  const valid = Number(b.quote_valid_days) || 0;

  return (
    <div className="settings-split">
      <form className="card admin-card" onSubmit={save}>
        <div className="card-title">The studio</div>
        <div className="form-grid-2">
          <label className="field">
            <span>Business name</span>
            <input value={b.name} onChange={set("name")} required />
          </label>
          <label className="field">
            <span>Tagline</span>
            <input value={b.tagline} onChange={set("tagline")} placeholder="What you make, in a few words" />
          </label>
        </div>
        <div className="form-grid-2">
          <label className="field">
            <span>Email</span>
            <input type="email" value={b.email} onChange={set("email")} />
          </label>
          <label className="field">
            <span>Phone</span>
            <input value={b.phone} onChange={set("phone")} />
          </label>
        </div>
        <label className="field">
          <span>Studio address</span>
          <input value={b.address} onChange={set("address")} placeholder="Leave empty if you'd rather not print it" />
        </label>

        <div className="card-title form-break">Invoices and quotes</div>
        <div className="form-grid-2">
          <label className="field">
            <span>HST registration number</span>
            <input value={b.hst_number} onChange={set("hst_number")} placeholder="123456789 RT0001" />
            <span className="field-hint">Prints under your contact details and on the HST report.</span>
          </label>
          <label className="field">
            <span>Tax on new invoices, %</span>
            <input type="number" min="0" max="30" step="0.01" value={b.tax_rate} onChange={set("tax_rate")} />
            <span className="field-hint">13 is Ontario HST.</span>
          </label>
        </div>
        <div className="form-grid-3">
          <label className="field">
            <span>Invoices are due in, days</span>
            <input type="number" min="0" max="365" step="1" value={b.payment_terms_days} onChange={set("payment_terms_days")} />
          </label>
          <label className="field">
            <span>Quotes stay valid for, days</span>
            <input type="number" min="0" max="365" step="1" value={b.quote_valid_days} onChange={set("quote_valid_days")} />
          </label>
          <label className="field">
            <span>Deposit asked on quotes, %</span>
            <input type="number" min="0" max="100" step="1" value={b.deposit_pct} onChange={set("deposit_pct")} />
          </label>
        </div>
        <label className="field">
          <span>Closing line on every invoice</span>
          <input value={b.invoice_footer} onChange={set("invoice_footer")} />
        </label>

        <div className="form-foot">
          <span className={"form-state" + (dirty ? " dirty" : "")}>{dirty ? "Unsaved changes" : "All changes saved"}</span>
          {dirty && <button type="button" className="btn btn-ghost" onClick={() => setB(start)}>Undo changes</button>}
          <button className="btn" type="submit" disabled={saving || !dirty}>{saving ? "Saving…" : "Save changes"}</button>
        </div>
      </form>

      <aside className="doc-preview" aria-label="How your details print on an invoice">
        <div className="doc-preview-label">How it prints</div>
        <div className="doc doc-mini">
          <div className="doc-brand-center">
            <div className="name">{words[0]}</div>
            {words.length > 1 && <div className="tag">{words.slice(1).join(" ")}</div>}
            {b.tagline && <div className="doc-tagline">{b.tagline}</div>}
            <div className="contact">{[b.email, b.phone].filter(Boolean).join(" | ") || "Your email and phone"}</div>
            {b.address && <div className="contact">{b.address}</div>}
            {b.hst_number
              ? <div className="contact">HST registration {b.hst_number}</div>
              : <div className="contact dp-missing">HST registration number</div>}
          </div>
          <hr className="doc-rule" />
          <div className="doc-kind-center">
            <div className="k">Invoice</div>
            <div className="n">INV-0042</div>
          </div>
          <div className="dp-lines" aria-hidden="true">
            <span style={{ width: "62%" }} /><span style={{ width: "48%" }} /><span style={{ width: "55%" }} />
          </div>
          <div className="dp-terms">
            {terms ? `Due ${terms} day${terms === 1 ? "" : "s"} after it's issued` : "Due date set on each invoice"}
            <br />
            {valid ? `Quotes valid for ${valid} days` : "Quote validity set on each quote"}
            {Number(b.deposit_pct) > 0 ? `, ${Number(b.deposit_pct)}% deposit to book` : ""}
          </div>
          {b.invoice_footer && <div className="doc-foot">{b.invoice_footer}</div>}
        </div>
      </aside>
    </div>
  );
}
