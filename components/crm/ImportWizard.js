"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Segmented, toast } from "../client";
import { send, Opt, Field } from "./kit";
import { parseCSV, guessMapping, IMPORT_FIELDS } from "@/lib/csv";
import { LEAD_SOURCES } from "@/lib/crm-constants";

const CHUNK = 250;

/* Upload → map columns → preview & resolve duplicates → import → summary. */
export default function ImportWizard({ users, me }) {
  const [step, setStep] = useState(1);
  const [kind, setKind] = useState("b2b");
  const [file, setFile] = useState(null);
  const [csv, setCsv] = useState({ headers: [], rows: [] });
  const [mapping, setMapping] = useState([]);
  const [preview, setPreview] = useState([]);
  const [actions, setActions] = useState({});
  const [owner, setOwner] = useState(String(me.id));
  const [source, setSource] = useState("ZoomInfo");
  const [addToPipe, setAddToPipe] = useState(true);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState(null);
  const [progress, setProgress] = useState(0);

  function onFile(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { toast("That file is over 5 MB — split it into smaller files", "err"); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseCSV(reader.result);
      if (!parsed.headers.length || !parsed.rows.length) { toast("Couldn't find any rows in that file", "err"); return; }
      if (parsed.rows.length > 2000) { toast("Up to 2,000 rows per import — the first 2,000 will be used", "err"); parsed.rows = parsed.rows.slice(0, 2000); }
      setFile(f.name);
      setCsv(parsed);
      setMapping(guessMapping(parsed.headers, kind));
      setStep(2);
    };
    reader.readAsText(f);
  }

  const mapped = useMemo(() => csv.rows.map((r, i) => {
    const o = { __ref: i };
    mapping.forEach((field, ci) => { if (field) o[field] = r[ci]; });
    return o;
  }), [csv, mapping]);

  async function runPreview() {
    const needs = kind === "b2b" ? ["name"] : ["name", "first_name"];
    if (!mapping.some((m) => needs.includes(m))) { toast(kind === "b2b" ? "Map a column to Company name" : "Map a column to Full name or First name", "err"); return; }
    setBusy(true);
    const out = [];
    for (let i = 0; i < mapped.length; i += CHUNK) {
      const r = await send("/api/crm/import", "POST", { mode: "preview", kind, rows: mapped.slice(i, i + CHUNK) });
      if (!r.ok) { setBusy(false); return; }
      out.push(...r.data.results);
    }
    setBusy(false);
    setPreview(out);
    const acts = {};
    out.forEach((p, i) => { acts[i] = p.errors.length ? "error" : p.duplicate ? "skip" : "create"; });
    setActions(acts);
    setStep(3);
  }

  async function commit() {
    setBusy(true);
    const batch = `imp${Date.now().toString(36)}`;
    let created = 0, skipped = 0;
    const rows = mapped.map((r, i) => ({ ...r, __action: actions[i] === "create" ? "create" : "skip" }));
    for (let i = 0; i < rows.length; i += CHUNK) {
      const r = await send("/api/crm/import", "POST", { mode: "commit", kind, batch, rows: rows.slice(i, i + CHUNK), owner_id: owner, lead_source: source, add_to_pipeline: addToPipe });
      if (!r.ok) { setBusy(false); toast("Import stopped part-way — re-running it will not create duplicates", "err"); return; }
      created += r.data.created; skipped += r.data.skipped;
      setProgress(Math.min(100, Math.round(((i + CHUNK) / rows.length) * 100)));
    }
    setBusy(false);
    setSummary({ created, skipped, errors: Object.values(actions).filter((a) => a === "error").length, batch });
    setStep(4);
  }

  const counts = {
    create: Object.values(actions).filter((a) => a === "create").length,
    skip: Object.values(actions).filter((a) => a === "skip").length,
    error: Object.values(actions).filter((a) => a === "error").length,
    dupes: preview.filter((p) => p.duplicate).length,
  };
  const fields = IMPORT_FIELDS[kind];
  const label = Object.fromEntries(fields);

  return (
    <>
      <div className="steps-bar">
        {["1 · Upload", "2 · Map columns", "3 · Preview & duplicates", "4 · Done"].map((s, i) => <span key={s} className={step === i + 1 ? "on" : ""}>{s}</span>)}
      </div>

      {step === 1 && (
        <div className="card stack">
          <Field label="What are you importing?">
            <Segmented options={[["b2b", "Businesses (ZoomInfo / Apollo / prospect list)"], ["b2c", "People (event leads, old inquiries)"]]} value={kind} onChange={setKind} />
          </Field>
          <Field label="CSV file" hint="Export as CSV from ZoomInfo, Apollo, Google Sheets or Excel. One header row. Nothing is saved until step 4.">
            <input type="file" accept=".csv,text/csv" onChange={onFile} />
          </Field>
        </div>
      )}

      {step === 2 && (
        <div className="card">
          <div className="card-title">Match your columns <span className="spacer" /><span className="muted">{file} · {csv.rows.length} rows</span></div>
          <p className="muted" style={{ marginBottom: 10 }}>We guessed what we could. Leave a column on “Don't import” to ignore it.</p>
          {csv.headers.map((h, i) => (
            <div className="map-row" key={i}>
              <div><strong>{h || `Column ${i + 1}`}</strong><div className="sample">{csv.rows.slice(0, 2).map((r) => r[i]).filter(Boolean).join(" · ").slice(0, 80) || "empty"}</div></div>
              <span className="muted">→</span>
              <select value={mapping[i] || ""} onChange={(e) => { const m = [...mapping]; m[i] = e.target.value; setMapping(m); }} aria-label={`Map ${h}`}>
                <option value="">Don't import</option>
                <Opt pairs={fields.filter(([k]) => k === mapping[i] || !mapping.includes(k))} />
              </select>
            </div>
          ))}
          <div className="form-grid-2" style={{ marginTop: 14 }}>
            <Field label="Assign to"><select value={owner} onChange={(e) => setOwner(e.target.value)}><Opt pairs={users.map((u) => [String(u.id), u.name])} /></select></Field>
            <Field label="Lead source (when the file has none)"><select value={source} onChange={(e) => setSource(e.target.value)}><Opt pairs={LEAD_SOURCES} /></select></Field>
          </div>
          <label className="check-row" style={{ marginTop: 8 }}><input type="checkbox" checked={addToPipe} onChange={(e) => setAddToPipe(e.target.checked)} />
            <span>Add every imported {kind === "b2b" ? "business" : "person"} to the {kind.toUpperCase()} pipeline with a first follow-up task</span></label>
          <div className="quick-actions" style={{ marginTop: 12 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setStep(1)}>← Back</button>
            <button className="btn btn-sm" disabled={busy} onClick={runPreview}>{busy ? "Checking…" : "Preview & check duplicates"}</button>
          </div>
        </div>
      )}

      {step === 3 && (
        <>
          <div className="kpis">
            <div className="card kpi"><div className="kpi-label">Will be created</div><div className="kpi-value">{counts.create}</div></div>
            <div className="card kpi"><div className="kpi-label">Possible duplicates</div><div className="kpi-value">{counts.dupes}</div><div className="kpi-sub">skipped unless you say otherwise</div></div>
            <div className="card kpi"><div className="kpi-label">Rows with problems</div><div className="kpi-value">{counts.error}</div><div className="kpi-sub">fix in the file and re-import</div></div>
          </div>
          <div className="card" style={{ padding: 0 }}>
            <div className="table-wrap" style={{ maxHeight: 520, overflowY: "auto" }}>
              <table className="dtable">
                <thead><tr><th>#</th><th>{kind === "b2b" ? "Company" : "Name"}</th><th>{kind === "b2b" ? "Decision-maker" : "Contact"}</th><th>Check</th><th>Action</th></tr></thead>
                <tbody>
                  {mapped.map((r, i) => {
                    const p = preview[i] || { errors: [] };
                    const name = kind === "b2b" ? r.name : (r.name || [r.first_name, r.last_name].filter(Boolean).join(" "));
                    const who = kind === "b2b"
                      ? [r.contact_name || [r.contact_first_name, r.contact_last_name].filter(Boolean).join(" "), r.contact_title, r.contact_email].filter(Boolean).join(" · ")
                      : [r.email, r.phone].filter(Boolean).join(" · ");
                    return (
                      <tr key={i} className={p.errors.length ? "row-err" : p.duplicate ? "row-dup" : ""}>
                        <td className="sub">{i + 2}</td>
                        <td>{name || <span className="muted">—</span>}</td>
                        <td className="sub">{who || "—"}</td>
                        <td className="sub">
                          {p.errors.join("; ")}
                          {p.duplicate && <>Duplicate — {p.duplicate.type === "file" ? p.duplicate.why : <><Link className="link-green" target="_blank" href={p.duplicate.type === "account" ? `/crm/accounts/${p.duplicate.id}` : `/crm/contacts/${p.duplicate.id}`}>{p.duplicate.label}</Link> ({p.duplicate.why})</>}</>}
                          {p.existingCustomer && <div>Matches customer {p.existingCustomer.name} — will be linked</div>}
                          {!p.errors.length && !p.duplicate && !p.existingCustomer && "OK"}
                        </td>
                        <td>
                          {p.errors.length ? <span className="pill pill-rust">Can't import</span> : (
                            <select className="inline-select" value={actions[i]} onChange={(e) => setActions({ ...actions, [i]: e.target.value })}>
                              <option value="create">Import</option><option value="skip">Skip</option>
                            </select>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <div className="quick-actions" style={{ marginTop: 12 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setStep(2)}>← Back to mapping</button>
            <button className="btn btn-ghost btn-sm" onClick={() => { const a = { ...actions }; preview.forEach((p, i) => { if (p.duplicate && !p.errors.length) a[i] = "create"; }); setActions(a); }}>Import duplicates too</button>
            <button className="btn btn-sm" disabled={busy || counts.create === 0} onClick={commit}>{busy ? `Importing… ${progress}%` : `Import ${counts.create} ${kind === "b2b" ? "businesses" : "people"}`}</button>
          </div>
        </>
      )}

      {step === 4 && summary && (
        <div className="card stack">
          <div className="detail-title" style={{ fontSize: 20 }}>Import complete</div>
          <div className="kpis">
            <div className="card kpi"><div className="kpi-label">Created</div><div className="kpi-value">{summary.created}</div></div>
            <div className="card kpi"><div className="kpi-label">Skipped (duplicates / your choice)</div><div className="kpi-value">{summary.skipped - summary.errors}</div></div>
            <div className="card kpi"><div className="kpi-label">Not imported (errors)</div><div className="kpi-value">{summary.errors}</div></div>
          </div>
          <div className="muted">Batch {summary.batch}{addToPipe ? ` · every record is in the ${kind.toUpperCase()} pipeline with a first task` : ""}.</div>
          <div className="quick-actions">
            <Link className="btn btn-sm" href={addToPipe ? `/crm/${kind}` : "/crm/leads"}>{addToPipe ? "Open the pipeline" : "Open leads"}</Link>
            <button className="btn btn-ghost btn-sm" onClick={() => { setStep(1); setSummary(null); setPreview([]); setCsv({ headers: [], rows: [] }); }}>Import another file</button>
          </div>
        </div>
      )}
      <div className="field-hint" style={{ marginTop: 10 }}>Fields available: {fields.map(([, l]) => l).join(", ")}.</div>
    </>
  );
}
