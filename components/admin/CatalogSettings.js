"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "../client";
import { IconTrash } from "../icons";

/* Products and add-ons on the public order form. Edits save when you leave a field. */
export default function CatalogSettings({ catalog }) {
  const router = useRouter();
  const [item, setItem] = useState({ kind: "product", name: "", price_label: "", price: "" });

  async function api(method, body, msg) {
    const res = await fetch("/api/catalog", {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (res.ok) { router.refresh(); if (msg) toast(msg); }
    else {
      const d = await res.json().catch(() => ({}));
      toast(d.error || "Couldn't update the catalog.", "err");
    }
    return res;
  }

  async function add(e) {
    e.preventDefault();
    if (!item.name.trim()) return;
    const res = await api("POST", item, `Added “${item.name.trim()}” to the order form`);
    if (res.ok) setItem({ ...item, name: "", price_label: "", price: "" });
  }

  const products = catalog.filter((c) => c.kind === "product");
  const addons = catalog.filter((c) => c.kind === "addon");

  function Rows({ items, empty }) {
    if (!items.length) return <div className="empty">{empty}</div>;
    return items.map((it) => (
      <div className={"catalog-row" + (it.active ? "" : " inactive")} key={it.id}>
        <button type="button" role="switch" aria-checked={!!it.active}
          aria-label={it.active ? `Hide ${it.name} from the order form` : `Show ${it.name} on the order form`}
          className={"switch" + (it.active ? " on" : "")}
          onClick={() => api("PATCH", { id: it.id, active: !it.active }, it.active ? `${it.name} is hidden from the order form` : `${it.name} is back on the order form`)} />
        <input type="text" defaultValue={it.name} aria-label="Name"
          onBlur={(e) => {
            if (e.target.value.trim() && e.target.value !== it.name) {
              api("PATCH", { id: it.id, name: e.target.value, price_label: it.price_label, price: it.price }, "Renamed");
            }
          }} />
        <input type="text" className="price-in" defaultValue={it.price_label || ""} placeholder={it.kind === "product" ? "From $60" : "+$5"} aria-label="Price shown"
          onBlur={(e) => {
            if (e.target.value !== (it.price_label || "")) {
              api("PATCH", { id: it.id, name: it.name, price_label: e.target.value, price: it.price }, "Price updated");
            }
          }} />
        <button type="button" className="icon-btn danger" aria-label={`Remove ${it.name}`} title="Remove"
          onClick={() => api("DELETE", { id: it.id }, `Removed ${it.name}`)}>
          <IconTrash size={14} />
        </button>
      </div>
    ));
  }

  return (
    <>
      <p className="muted settings-lede">
        What customers can pick on your <a className="link-green" href="/order" target="_blank" rel="noreferrer">order form</a>.
        Flip the switch to hide something for a season without losing it. Names and prices save when you click away.
      </p>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card admin-card">
          <div className="card-title">Products <small>{products.filter((p) => p.active).length} showing</small></div>
          <Rows items={products} empty="No products yet. Add your first one below." />
        </section>
        <section className="card admin-card">
          <div className="card-title">Add-ons <small>{addons.filter((p) => p.active).length} showing</small></div>
          <Rows items={addons} empty="No add-ons yet." />
        </section>
      </div>
      <section className="card admin-card">
        <div className="card-title">Add to the order form</div>
        <form className="catalog-add" onSubmit={add}>
          <div className="seg" role="group" aria-label="Type">
            <button type="button" className={item.kind === "product" ? "on" : ""} onClick={() => setItem({ ...item, kind: "product" })}>Product</button>
            <button type="button" className={item.kind === "addon" ? "on" : ""} onClick={() => setItem({ ...item, kind: "addon" })}>Add-on</button>
          </div>
          <input value={item.name} onChange={(e) => setItem({ ...item, name: e.target.value })} required
            placeholder={item.kind === "product" ? "Dried flower frame" : "Handwritten card"} aria-label="Name" />
          <input value={item.price_label} onChange={(e) => setItem({ ...item, price_label: e.target.value })}
            placeholder={item.kind === "product" ? "From $60" : "+$15"} aria-label="Price shown to customers" className="price-in" />
          <button className="btn" type="submit">Add</button>
        </form>
      </section>
    </>
  );
}
