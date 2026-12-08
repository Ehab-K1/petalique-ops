"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Modal, toast } from "../client";
import { send, Field, Opt, localToday } from "./kit";
import LogActivity from "./LogActivity";
import TaskForm from "./TaskForm";
import { EMAIL_TEMPLATES, fillTemplate } from "@/lib/crm-templates";
import { IconPhone, IconCheck, IconMail, IconPencil, IconCalendar, IconFile, IconCalculator } from "../icons";

/*
 * The profile quick-action bar: log a call, create a task, prepare an email,
 * add a note, book a meeting, create a quote. Drafts are prepared here but
 * sent from the user's own mail app — nothing goes out automatically.
 */
export default function QuickActions({ ctx, person = {}, users = [], business = {}, me, pipeline, quoteHref, calcHref, extra }) {
  const router = useRouter();
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState("");
  const [meet, setMeet] = useState({ date: localToday(), time: "10:00", where: "", notes: "" });
  const tpls = EMAIL_TEMPLATES.filter((t) => t.pipeline === "any" || !pipeline || t.pipeline === pipeline);
  const [tplKey, setTplKey] = useState(tpls[0]?.key);
  const vars = {
    first_name: String(person.name || "").split(" ")[0],
    company: person.company || "",
    occasion: person.occasion || "event",
    date: person.date || "",
    my_name: me?.name || "",
    business_phone: business.phone || "",
    business_email: business.email || "",
  };
  const tpl = tpls.find((t) => t.key === tplKey) || tpls[0];
  const [draft, setDraft] = useState(null);
  const optedOut = person.consent === "unsubscribed";

  function openEmail() {
    setDraft({ subject: fillTemplate(tpl?.subject, vars), body: fillTemplate(tpl?.body, vars) });
    setOpen("email");
  }
  function pickTpl(k) {
    setTplKey(k);
    const t = tpls.find((x) => x.key === k);
    setDraft({ subject: fillTemplate(t.subject, vars), body: fillTemplate(t.body, vars) });
  }

  async function saveNote(e) {
    e.preventDefault();
    if (!note.trim()) return;
    const r = await send("/api/crm/activities", "POST", { ...ctx, type: "note", notes: note });
    if (r.ok) { toast("Note added"); setNote(""); setOpen(null); router.refresh(); }
  }
  async function bookMeeting(e) {
    e.preventDefault();
    const r1 = await send("/api/crm/tasks", "POST", {
      ...ctx, title: `Meeting with ${person.name || "client"}${meet.where ? ` — ${meet.where}` : ""}`,
      type: "meeting", due_date: meet.date, due_time: meet.time, priority: "high", notes: meet.notes,
    });
    if (!r1.ok) return;
    // logging the booking advances the deal (Meeting Booked / Consultation) and pauses the cadence
    await send("/api/crm/activities", "POST", { ...ctx, type: "follow_up", outcome: "meeting_booked", notes: `Meeting booked for ${meet.date} ${meet.time}${meet.where ? ` at ${meet.where}` : ""}` });
    toast("Meeting booked — on the task list and planner");
    setOpen(null);
    router.refresh();
  }
  async function markEmailSent() {
    const r = await send("/api/crm/activities", "POST", { ...ctx, type: "email", outcome: "", subject: draft.subject, notes: draft.body.slice(0, 1500) });
    if (r.ok) { toast("Email logged"); setOpen(null); router.refresh(); }
  }

  const mailto = draft && person.email
    ? `mailto:${encodeURIComponent(person.email)}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`
    : null;

  return (
    <>
      <div className="quick-actions">
        <button className="btn btn-sm" onClick={() => setOpen("log")}><IconPhone size={13} /> Log call</button>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen("task")}><IconCheck size={13} /> Task</button>
        <button className="btn btn-ghost btn-sm" onClick={openEmail}><IconMail size={13} /> Email draft</button>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen("note")}><IconPencil size={13} /> Note</button>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen("meet")}><IconCalendar size={13} /> Book meeting</button>
        {quoteHref && <Link className="btn btn-ghost btn-sm" href={quoteHref}><IconFile size={13} /> Create quote</Link>}
        {calcHref && <Link className="btn btn-ghost btn-sm" href={calcHref}><IconCalculator size={13} /> Profit check</Link>}
        {extra}
      </div>

      {open === "log" && <LogActivity context={{ ...ctx, label: person.name }} onClose={() => setOpen(null)} />}
      {open === "task" && <TaskForm links={ctx} users={users} onClose={() => setOpen(null)} />}
      {open === "note" && (
        <Modal title="Add a note" onClose={() => setOpen(null)}>
          <form className="stack" onSubmit={saveNote}>
            <textarea rows={5} value={note} onChange={(e) => setNote(e.target.value)} autoFocus placeholder="Saved to the timeline with your name and the time." />
            <button className="btn">Save note</button>
          </form>
        </Modal>
      )}
      {open === "meet" && (
        <Modal title={`Book a meeting${person.name ? ` with ${person.name}` : ""}`} onClose={() => setOpen(null)}>
          <form className="stack" onSubmit={bookMeeting}>
            <div className="form-grid-2">
              <Field label="Date"><input type="date" value={meet.date} onChange={(e) => setMeet({ ...meet, date: e.target.value })} required /></Field>
              <Field label="Time"><input type="time" value={meet.time} onChange={(e) => setMeet({ ...meet, time: e.target.value })} /></Field>
            </div>
            <Field label="Where"><input value={meet.where} onChange={(e) => setMeet({ ...meet, where: e.target.value })} placeholder="Studio, their venue, Zoom…" /></Field>
            <Field label="Agenda / notes"><textarea rows={2} value={meet.notes} onChange={(e) => setMeet({ ...meet, notes: e.target.value })} /></Field>
            <button className="btn">Book meeting</button>
          </form>
        </Modal>
      )}
      {open === "email" && draft && (
        <Modal title="Prepare an email" onClose={() => setOpen(null)}>
          <div className="stack">
            {optedOut && <div className="calc-warning calc-danger">This person has opted out of marketing messages (CASL). Only send if it is a direct reply to something they asked for.</div>}
            <Field label="Template">
              <select value={tplKey} onChange={(e) => pickTpl(e.target.value)}><Opt pairs={tpls.map((t) => [t.key, t.label])} /></select>
            </Field>
            <Field label="Subject"><input value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} /></Field>
            <Field label="Message"><textarea rows={12} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} /></Field>
            <div className="muted">Anything in [brackets] still needs filling in. Nothing is sent from here.</div>
            <div className="quick-actions">
              {mailto ? <a className="btn btn-sm" href={mailto}>Open in my email app</a> : <span className="muted">No email address on file.</span>}
              <button className="btn btn-ghost btn-sm" onClick={async () => { try { await navigator.clipboard.writeText(`${draft.subject}\n\n${draft.body}`); toast("Copied"); } catch { toast("Couldn't copy", "err"); } }}>Copy</button>
              <button className="btn btn-ghost btn-sm" onClick={markEmailSent}>I sent it — log it</button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
