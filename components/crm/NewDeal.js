"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal, toast } from "../client";
import { send, Opt, Field } from "./kit";
import { STAGES, OCCASIONS, PRIORITIES } from "@/lib/crm-constants";

/* Open a new deal for an existing business, person or customer (repeat business). */
export default function NewDeal({ pipeline, links, defaultTitle, users, onClose }) {
  const router = useRouter();
  const [f, setF] = useState({
    title: defaultTitle || "", stage: STAGES[pipeline][0].key, value: "", monthly_value: "", occasion: "",
    product_requested: "", required_date: "", priority: "medium", owner_id: "", next_action: "", next_follow_up: "",
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save(e) {
    e.preventDefault();
    const r = await send("/api/crm/opportunities", "POST", { ...links, pipeline, ...f });
    if (r.ok) { toast("Deal created with a first task"); router.push(`/crm/opportunities/${r.data.id}`); onClose(); }
  }
  return (
    <Modal title={`New ${pipeline.toUpperCase()} deal`} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <Field label="Deal name"><input value={f.title} onChange={set("title")} placeholder={pipeline === "b2b" ? "e.g. Weekly lobby arrangements" : "e.g. Aisha — Mehndi"} /></Field>
        <div className="form-grid-2">
          <Field label="Starting stage"><select value={f.stage} onChange={set("stage")}><Opt pairs={STAGES[pipeline].filter((s) => !["closed_won", "closed_lost"].includes(s.key)).map((s) => [s.key, s.label])} /></select></Field>
          <Field label="Priority"><select value={f.priority} onChange={set("priority")}><Opt pairs={PRIORITIES} /></select></Field>
          <Field label={pipeline === "b2b" ? "Deal value ($)" : "Estimated order value ($)"}><input type="number" min="0" value={f.value} onChange={set("value")} /></Field>
          {pipeline === "b2b"
            ? <Field label="Monthly value ($)"><input type="number" min="0" value={f.monthly_value} onChange={set("monthly_value")} /></Field>
            : <Field label="Occasion"><select value={f.occasion} onChange={set("occasion")}><Opt blank="—" pairs={OCCASIONS} /></select></Field>}
          <Field label="Required date"><input type="date" value={f.required_date} onChange={set("required_date")} /></Field>
          <Field label="Owner"><select value={f.owner_id} onChange={set("owner_id")}><option value="">Me</option><Opt pairs={users.map((u) => [u.id, u.name])} /></select></Field>
        </div>
        <Field label={pipeline === "b2b" ? "Products" : "Requested arrangement"}><input value={f.product_requested} onChange={set("product_requested")} /></Field>
        <div className="form-grid-2">
          <Field label="First next action"><input value={f.next_action} onChange={set("next_action")} /></Field>
          <Field label="Due"><input type="date" value={f.next_follow_up} onChange={set("next_follow_up")} /></Field>
        </div>
        <button className="btn">Create deal</button>
      </form>
    </Modal>
  );
}
