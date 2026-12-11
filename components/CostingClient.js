"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "./client";
import { money } from "./ui";
import { recipeCost, norm, KINDS } from "@/lib/costing-shared.js";

const KIND_WORD = { stem: "Stem", product: "Product", good: "Hard good" };

async function call(body) {
  const res = await fetch("/api/costing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : { error: "No connection. Check your internet and try again." };
  return { ok: !!res?.ok, data };
}

const shortDay = (iso) => {
  const [y, m, d] = String(iso || "").slice(0, 10).split("-").map(Number);
  return y ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" }) : "";
};
const summary = (lines) => lines.map((l) => (l.kind === "good" && l.qty === 1 ? l.item : `${l.qty} ${l.item}`)).join(" · ");

/* the paste box: any tab of the fill-in sheet, header row included */
function SheetImport({ open: startOpen }) {
  const router = useRouter();
  const [open, setOpen] = useState(startOpen);
  const [text, setText] = useState("");
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  async function read() {
    setBusy(true);
    const r = await call({ action: "import.preview", text });
    setBusy(false);
    if (r.ok) setPreview(r.data); else toast(r.data.error || "Couldn't read that.", "err");
  }
  async function commit() {
    setBusy(true);
    const r = await call({ action: "import.commit", text });
    setBusy(false);
    if (!r.ok) { toast(r.data.error || "Couldn't bring that in.", "err"); return; }
    const d = r.data;
    toast(`Brought in ${[d.recipes && `${d.recipes} recipes`, d.stems && `${d.stems} varieties`, d.rentals && `${d.rentals} rentals`, d.limits && `${d.limits} limits`].filter(Boolean).join(", ")}`);
    setText(""); setPreview(null); setOpen(false);
    router.refresh();
  }
  const words = (p) => [
    p.recipes && `${p.recipes} recipe${p.recipes === 1 ? "" : "s"} (${p.lines} lines)`,
    p.stems && `${p.stems} stem variet${p.stems === 1 ? "y" : "ies"}`,
    p.rentals && `${p.rentals} rental${p.rentals === 1 ? "" : "s"}`,
    p.limits && `${p.limits} date limit${p.limits === 1 ? "" : "s"}`,
  ].filter(Boolean);

  if (!open) {
    return (
      <div className="import-closed">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>Bring in the fill-in sheet</button>
      </div>
    );
  }
  return (
    <section className="card import-card">
      <div className="card-title">Bring in the fill-in sheet</div>
      <p className="muted settings-lede">
        In the sheet, open a tab (Recipes, Stems, Rentals or Date limits), select everything including the header row, copy, and
        paste it here. Paste one tab or several, one after another. A recipe or rental with the same name is replaced.
      </p>
      <textarea className="import-box" rows={6} value={text} onChange={(e) => { setText(e.target.value); setPreview(null); }}
        placeholder={"Product\tVariant\tKind\tItem\tQty\tUnit cost\tNotes\nRose Bouquet\tDozen\tstem\tRose, red\t12\t\t"} />
      {preview && (
        <p className={"import-preview" + (words(preview).length ? "" : " empty")}>
          {words(preview).length ? `Ready: ${words(preview).join(", ")}.` : "Nothing recognised. Include the tab's header row."}
          {preview.ignored ? ` ${preview.ignored} row${preview.ignored === 1 ? "" : "s"} left out: no name, or no quantity yet.` : ""}
        </p>
      )}
      <div className="form-foot">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Close</button>
        {!preview || !words(preview).length
          ? <button type="button" className="btn btn-sm" disabled={busy || !text.trim()} onClick={read}>{busy ? "Reading…" : "Read it"}</button>
          : <button type="button" className="btn btn-sm" disabled={busy} onClick={commit}>{busy ? "Bringing it in…" : "Bring it in"}</button>}
      </div>
    </section>
  );
}

/* a recipe being written: the lines, and what one costs as you type */
function RecipeEditor({ initial, recipes, stemNames, costMap, floorPct, onSaved, onCancel }) {
  const [f, setF] = useState(() => ({
    id: initial?.id || 0, product: initial?.product || "", variant: initial?.variant || "", notes: initial?.notes || "", price: "",
    lines: initial?.lines?.length ? initial.lines.map((l) => ({ ...l, qty: String(l.qty), unit_cost: l.unit_cost === null || l.unit_cost === undefined ? "" : String(l.unit_cost) })) : [{ kind: "stem", item: "", qty: "", unit_cost: "" }],
  }));
  const [busy, setBusy] = useState(false);
  const setLine = (i, patch) => setF({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const live = useMemo(() => {
    const lines = f.lines.filter((l) => l.item && Number(l.qty) > 0).map((l) => ({ kind: l.kind, item: l.item, qty: Number(l.qty), unit_cost: l.unit_cost === "" ? null : Number(l.unit_cost) }));
    const others = recipes.filter((r) => r.id !== f.id);
    return recipeCost({ product: f.product, variant: f.variant, lines }, others, (name) => costMap[norm(name)] ?? null);
  }, [f, recipes, costMap]);
  const price = Number(f.price) || 0;
  const margin = price > 0 ? Math.round(((price - live.cost) / price) * 100) : null;

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    const r = await call({ action: "recipe.save", ...f, lines: f.lines.map((l) => ({ ...l, qty: Number(l.qty), unit_cost: l.unit_cost === "" ? null : Number(l.unit_cost) })) });
    setBusy(false);
    if (!r.ok) { toast(r.data.error || "Couldn't save the recipe.", "err"); return; }
    toast("Recipe saved");
    onSaved();
  }

  return (
    <form className="recipe-edit" onSubmit={save}>
      <div className="recipe-edit-head">
        <label className="field"><span>Product</span><input value={f.product} maxLength={120} onChange={(e) => setF({ ...f, product: e.target.value })} placeholder="Rose Bouquet" required /></label>
        <label className="field"><span>Variant (optional)</span><input value={f.variant} maxLength={120} onChange={(e) => setF({ ...f, variant: e.target.value })} placeholder="Dozen" /></label>
      </div>
      <p className="field-hint">
        Name it as the store or your quotes do. A variant covers the variants that start with it: “Dozen” is used for “Dozen / Red” and “Dozen / Pink”. No variant: any variant.
      </p>
      <datalist id="stem-names">{stemNames.map((n) => <option key={n} value={n} />)}</datalist>
      <datalist id="product-names">{recipes.filter((r) => r.id !== f.id).map((r) => { const v = [r.product, r.variant].filter(Boolean).join(" — "); return <option key={r.id} value={v} />; })}</datalist>
      <div className="recipe-lines">
        <div className="recipe-line recipe-line-head" aria-hidden="true"><span>Kind</span><span>Item</span><span>How many</span><span>Cost each</span><span /></div>
        {f.lines.map((l, i) => (
          <div className="recipe-line" key={i}>
            <select value={l.kind} onChange={(e) => setLine(i, { kind: e.target.value })} aria-label="Kind">
              {KINDS.map((k) => <option key={k} value={k}>{KIND_WORD[k]}</option>)}
            </select>
            <input value={l.item} maxLength={120} list={l.kind === "stem" ? "stem-names" : l.kind === "product" ? "product-names" : undefined}
              onChange={(e) => setLine(i, { item: e.target.value })} aria-label="Item"
              placeholder={l.kind === "stem" ? "Rose, red" : l.kind === "product" ? "Rose Bouquet — Dozen" : "Vase, ribbon, box"} />
            <input type="number" min="0" step="0.5" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} aria-label="How many" placeholder="Qty" />
            <input type="number" min="0" step="0.01" value={l.unit_cost} onChange={(e) => setLine(i, { unit_cost: e.target.value })} aria-label="Cost each"
              placeholder={l.kind === "stem" && costMap[norm(l.item)] != null ? Number(costMap[norm(l.item)]).toFixed(2) : l.kind === "product" ? "from its recipe" : "Cost each"}
              disabled={l.kind === "product"} />
            <button type="button" className="icon-btn danger" aria-label="Remove line" onClick={() => setF({ ...f, lines: f.lines.length > 1 ? f.lines.filter((_, j) => j !== i) : [{ kind: "stem", item: "", qty: "", unit_cost: "" }] })}>×</button>
          </div>
        ))}
      </div>
      <div><button type="button" className="btn btn-ghost btn-sm" onClick={() => setF({ ...f, lines: [...f.lines, { kind: "stem", item: "", qty: "", unit_cost: "" }] })}>+ Add a line</button></div>
      <div className="recipe-cost-live">
        <div>
          <strong>Costs {live.unknown.length ? "at least " : ""}{money(live.cost)} to make</strong>
          {live.unknown.length > 0 && <div className="muted">No cost yet for {live.unknown.join(", ")}. Log it on an intake, or type a cost on the line.</div>}
        </div>
        <label className="inline-field">
          <span>Sells for</span>
          <input type="number" min="0" step="0.01" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} placeholder="85" aria-label="Price, to see the margin" />
        </label>
        {margin !== null && <span className={"recipe-margin" + (margin < floorPct ? " low" : "")}>{margin}% margin{margin < floorPct ? `, under your ${floorPct}%` : ""}</span>}
      </div>
      <label className="field"><span>Notes</span><input value={f.notes} maxLength={500} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Swap baby's breath for wax flower in winter" /></label>
      <div className="form-foot">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-sm" disabled={busy}>{busy ? "Saving…" : "Save recipe"}</button>
      </div>
    </form>
  );
}

function ShipmentForm({ batches, onDone, onCancel }) {
  const [f, setF] = useState({ received_date: new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" }), supplier: "", reference: "", freight: "", customs: "", broker: "", other: "", spread: "stems" });
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const free = batches.filter((b) => !b.shipment_id);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    const r = await call({ action: "shipment.save", ...f, batch_ids: [...picked] });
    setBusy(false);
    if (!r.ok) { toast(r.data.error || "Couldn't save the shipment.", "err"); return; }
    toast("Shipment logged; those stems now carry their share of the fees");
    onDone();
  }
  return (
    <form className="ship-form" onSubmit={save}>
      <div className="ship-grid">
        <label className="field"><span>Received</span><input type="date" value={f.received_date} onChange={set("received_date")} /></label>
        <label className="field"><span>Supplier</span><input value={f.supplier} maxLength={80} onChange={set("supplier")} placeholder="The farm or wholesaler" /></label>
        <label className="field"><span>Reference</span><input value={f.reference} maxLength={80} onChange={set("reference")} placeholder="Air waybill, invoice no." /></label>
        <label className="field"><span>Freight</span><input type="number" min="0" step="0.01" value={f.freight} onChange={set("freight")} placeholder="0.00" /></label>
        <label className="field"><span>Customs and duty</span><input type="number" min="0" step="0.01" value={f.customs} onChange={set("customs")} placeholder="0.00" /></label>
        <label className="field"><span>Broker</span><input type="number" min="0" step="0.01" value={f.broker} onChange={set("broker")} placeholder="0.00" /></label>
        <label className="field"><span>Other</span><input type="number" min="0" step="0.01" value={f.other} onChange={set("other")} placeholder="Boxes, ice, pickup" /></label>
        <label className="field"><span>Share the fees</span>
          <select value={f.spread} onChange={set("spread")}>
            <option value="stems">by stems (same amount per stem)</option>
            <option value="value">by value (dearer stems carry more)</option>
          </select>
        </label>
      </div>
      <div className="ship-batches">
        <div className="field-label">Batches in this shipment</div>
        {free.length === 0 ? <p className="muted">No intake in the last 45 days that isn't already on a shipment. Log the intake on Stems first.</p> : (
          free.map((b) => (
            <label key={b.id} className={"ship-batch" + (picked.has(b.id) ? " on" : "")}>
              <input type="checkbox" checked={picked.has(b.id)} onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(b.id)) n.delete(b.id); else n.add(b.id); return n; })} />
              <span><strong>{b.variety}</strong> <span className="muted">· {b.initial_quantity} stems · {shortDay(b.intake_date)}{b.source ? ` · ${b.source}` : ""}</span></span>
              <span className="muted">{b.unit_cost != null ? `${money(b.unit_cost)} a stem from the farm` : "no farm price"}</span>
            </label>
          ))
        )}
      </div>
      <div className="form-foot">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-sm" disabled={busy || !picked.size}>{busy ? "Saving…" : `Log the shipment${picked.size ? ` (${picked.size})` : ""}`}</button>
      </div>
    </form>
  );
}

export default function CostingClient({ recipes, varieties, stemNames, costMap, shipments, batches, floorPct }) {
  const router = useRouter();
  const [editing, setEditing] = useState(null); // recipe, or {} for a new one
  const [shipping, setShipping] = useState(false);
  const [floor, setFloor] = useState(String(floorPct));
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const shown = recipes.filter((r) => !q || norm(`${r.product} ${r.variant}`).includes(norm(q)));

  async function act(body, ok) {
    setBusy(true);
    const r = await call(body);
    setBusy(false);
    if (r.ok) { if (ok) toast(ok); router.refresh(); return true; }
    toast(r.data.error || "That didn't save.", "err");
    return false;
  }

  return (
    <>
      <SheetImport open={recipes.length === 0 && varieties.length === 0} />

      <section className="card">
        <div className="card-title">
          Recipes
          <span className="spacer" />
          <form className="floor-form" onSubmit={(e) => { e.preventDefault(); act({ action: "floor.save", floorPct: floor }, `Margin warning at ${floor}%`); }}>
            <label className="inline-field"><span>Warn me under</span>
              <input type="number" min={0} max={95} value={floor} onChange={(e) => setFloor(e.target.value)} aria-label="Margin warning, percent" />
              <span>% margin</span>
            </label>
            {String(floorPct) !== floor && <button type="submit" className="btn btn-ghost btn-sm" disabled={busy}>Save</button>}
          </form>
        </div>
        {editing ? (
          <RecipeEditor initial={editing.id ? editing : null} recipes={recipes} stemNames={stemNames} costMap={costMap} floorPct={floorPct}
            onSaved={() => { setEditing(null); router.refresh(); }} onCancel={() => setEditing(null)} />
        ) : (
          <div className="recipe-tools">
            <input className="recipe-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a recipe" aria-label="Find a recipe" />
            <button type="button" className="btn btn-sm" onClick={() => setEditing({})}>Add a recipe</button>
          </div>
        )}
        {editing ? null : recipes.length === 0 ? (
          <p className="muted" style={{ margin: "12px 0 0" }}>No recipes yet. Bring in the fill-in sheet, or add one: what goes into a product, so the app can cost it and work out what to buy.</p>
        ) : (
          <ul className="recipe-list">
            {shown.map((r) => (
              <li key={r.id} className="recipe-row">
                <div className="recipe-name"><strong>{r.product}</strong><span className="muted">{r.variant || "any variant"}</span></div>
                <div className="recipe-sum">
                  {summary(r.lines)}
                  {r.unknown.length > 0 && <div className="rent-bad">No cost yet: {r.unknown.join(", ")}</div>}
                </div>
                <div className="recipe-cost"><strong>{r.unknown.length ? "≥ " : ""}{money(r.cost)}</strong><span className="muted">to make</span></div>
                <div className="recipe-acts">
                  <button type="button" className="link-btn" onClick={() => setEditing(r)}>Edit</button>
                  <button type="button" className="link-btn danger" disabled={busy}
                    onClick={() => window.confirm(`Delete the recipe for ${r.product}${r.variant ? ` — ${r.variant}` : ""}?`) && act({ action: "recipe.delete", id: r.id }, "Recipe deleted")}>Delete</button>
                </div>
              </li>
            ))}
            {shown.length === 0 && <li className="recipe-row muted">No recipe matches “{q}”.</li>}
          </ul>
        )}
        {!editing && (
          <p className="field-hint" style={{ marginTop: 12 }}>
            Costs show on your quotes as you write them (never on the client's copy), and the Planner turns booked orders into a buy list.
          </p>
        )}
      </section>

      <div className="cost-stack">
        <section className="card">
          <div className="card-title">Stem varieties<small>bunch sizes for the buy list</small></div>
          {varieties.length === 0 ? <p className="muted" style={{ margin: 0 }}>Bring in the Stems tab of the fill-in sheet, or add a variety below.</p> : (
            <div className="table-wrap">
              <table className="dtable compact variety-table">
                <thead><tr><th>Variety</th><th className="num">Per bunch</th><th className="num">A stem, landed</th><th className="num hide-sm">On hand</th></tr></thead>
                <tbody>
                  {varieties.map((v) => (
                    <tr key={v.id}>
                      <td><strong>{v.name}</strong>{v.supplier || v.notes ? <div className="muted">{[v.supplier, v.notes].filter(Boolean).join(", ")}</div> : null}</td>
                      <td className="num">
                        <input className="cell-input" type="number" min={1} defaultValue={v.bunch_size ?? ""} aria-label={`Stems per bunch of ${v.name}`}
                          onBlur={(e) => { if (e.target.value !== String(v.bunch_size ?? "")) act({ action: "variety.save", ...v, bunch_size: e.target.value }, "Saved"); }} />
                      </td>
                      <td className="num">{v.cost != null ? money(v.cost) : <span className="muted">no cost yet</span>}</td>
                      <td className="num hide-sm">{v.on_hand}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <form className="variety-add" onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            if (await act({ action: "variety.save", name: fd.get("name"), bunch_size: fd.get("bunch"), supplier: fd.get("supplier") }, "Variety added")) e.currentTarget.reset();
          }}>
            <input name="name" placeholder="Variety" list="variety-names" aria-label="Variety" required />
            <datalist id="variety-names">{stemNames.map((n) => <option key={n} value={n} />)}</datalist>
            <input name="bunch" type="number" min={1} placeholder="Per bunch" aria-label="Stems per bunch" />
            <input name="supplier" placeholder="Supplier" aria-label="Supplier" />
            <button type="submit" className="btn btn-ghost btn-sm" disabled={busy}>Add</button>
          </form>
        </section>

        <section className="card">
          <div className="card-title">
            Shipments<small>freight and customs in the stem cost</small>
            <span className="spacer" />
            {!shipping && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShipping(true)}>Log a shipment</button>}
          </div>
          {shipping ? (
            <ShipmentForm batches={batches} onDone={() => { setShipping(false); router.refresh(); }} onCancel={() => setShipping(false)} />
          ) : shipments.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              When a box arrives with freight, customs or broker fees, log it here and tick its batches. Their cost per stem becomes the farm price plus their share.
            </p>
          ) : (
            <ul className="rent-list">
              {shipments.map((s) => {
                const fees = Number(s.freight) + Number(s.customs) + Number(s.broker) + Number(s.other);
                return (
                  <li key={s.id} className="rent-row">
                    <div className="rent-row-main">
                      <div><strong>{shortDay(s.received_date)}</strong>{s.supplier ? ` · ${s.supplier}` : ""}{s.reference ? <span className="muted"> · {s.reference}</span> : null}</div>
                      <div className="muted rent-row-sub">
                        {money(fees)} in fees over {s.batches} batch{s.batches === 1 ? "" : "es"} ({s.stems} stems)
                        {s.stems > 0 && s.spread === "stems" ? `, ${money(fees / s.stems)} a stem` : s.spread === "value" ? ", shared by value" : ""}
                      </div>
                    </div>
                    <button type="button" className="link-btn danger" disabled={busy}
                      onClick={() => window.confirm("Remove this shipment? Its batches go back to the farm price.") && act({ action: "shipment.delete", id: s.id }, "Shipment removed")}>Remove</button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
