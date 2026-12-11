"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { prepareImage } from "./Photos";
import { FAIL_REASONS, reasonLabel, mapsSearchUrl, mapsRouteUrl, telHref, postalArea } from "@/lib/runs-shared.js";

async function post(token, body) {
  try {
    const res = await fetch(`/api/public/runs/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { error: "No signal. Move somewhere with a connection and tap again." } };
  }
}

const timeOf = (ts) => {
  const d = new Date(ts);
  return isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", timeZone: "America/Toronto" });
};

/* One stop: who, where, when, and the two things a courier can say about it. */
function Stop({ stop, n, token, onDone, next }) {
  const [mode, setMode] = useState(""); // "" | deliver | fail
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [photo, setPhoto] = useState(null);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const file = useRef(null);
  const area = postalArea(stop.address);
  const tel = telHref(stop.phone);

  async function pick(e) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setError("");
    try {
      setPhoto(await prepareImage(f, { max: 1600, quality: 0.78, thumb: 360 }));
    } catch (err) {
      setError(err.message || "That photo couldn't be opened. Take it again.");
    }
  }

  async function send(body) {
    setBusy(true);
    setError("");
    const r = await post(token, { stop_id: stop.id, ...body });
    setBusy(false);
    if (!r.ok) { setError(r.data.error || "That didn't save. Tap again."); return; }
    setMode(""); setPhoto(null); setNote(""); setReason("");
    onDone();
  }

  if (stop.status !== "pending") {
    const ok = stop.status === "delivered";
    return (
      <li className={"run-stop done " + (ok ? "ok" : "fail")}>
        <span className="run-n" aria-hidden="true">{n}</span>
        <div className="run-stop-main">
          <div className="run-who">{stop.name}</div>
          <div className="run-addr-quiet">{stop.address}</div>
          <div className={"run-result " + (ok ? "ok" : "fail")}>
            {ok ? `Delivered ${timeOf(stop.done_at)}` : `Couldn't deliver: ${reasonLabel(stop.reason)}`}
            {stop.note ? ` · “${stop.note}”` : ""}
          </div>
          {!ok && (
            <button type="button" className="run-link" disabled={busy} onClick={() => send({ action: "retry" })}>
              {busy ? "Saving…" : "Try this one again"}
            </button>
          )}
          {error && <p className="run-error" role="alert">{error}</p>}
        </div>
        {ok && stop.photo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="run-thumb" src={`/api/public/media/${stop.photo}?v=thumb`} alt="Photo at the door" />
        )}
      </li>
    );
  }

  return (
    <li className={"run-stop" + (next ? " next" : "")}>
      <span className="run-n" aria-hidden="true">{n}</span>
      <div className="run-stop-main">
        <div className="run-who">{stop.name}</div>
        {stop.buyer && <div className="run-buyer">from {stop.buyer}</div>}
        <a className="run-addr" href={mapsSearchUrl(stop.address)} target="_blank" rel="noreferrer">
          {stop.address || "No address on the order. Call the studio."}
        </a>
        <div className="run-meta">
          {stop.window && <span className="run-when">{stop.window}</span>}
          {area && <span className="run-area">{area}</span>}
        </div>
        {stop.what && <div className="run-what">{stop.what}</div>}
        {stop.notes && <div className="run-notes">{stop.notes}</div>}
        {stop.order_status === "cancelled" && <div className="run-error">Cancelled by the studio. Call them before leaving it.</div>}

        {mode === "" && (
          <div className="run-actions">
            <button type="button" className="run-btn main" onClick={() => setMode("deliver")}>Delivered</button>
            <button type="button" className="run-btn" onClick={() => setMode("fail")}>Couldn't deliver</button>
            {tel && <a className="run-btn quiet" href={tel}>Call</a>}
          </div>
        )}

        {mode === "deliver" && (
          <div className="run-panel">
            <input ref={file} type="file" accept="image/*" capture="environment" hidden onChange={pick} />
            {photo ? (
              <div className="run-photo">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.thumb} alt="Photo at the door" />
                <button type="button" className="run-link" onClick={() => file.current?.click()}>Take it again</button>
              </div>
            ) : (
              <button type="button" className="run-btn main wide" onClick={() => file.current?.click()}>Take a photo at the door</button>
            )}
            <label className="run-field">
              <span>Note for the studio (optional)</span>
              <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Left with the concierge" />
            </label>
            {error && <p className="run-error" role="alert">{error}</p>}
            <div className="run-actions">
              <button type="button" className="run-btn main" disabled={busy || !photo}
                onClick={() => send({ action: "delivered", photo: photo.data, thumb: photo.thumb, width: photo.width, height: photo.height, note })}>
                {busy ? "Saving…" : "Mark delivered"}
              </button>
              <button type="button" className="run-btn" disabled={busy} onClick={() => { setMode(""); setPhoto(null); setError(""); }}>Back</button>
            </div>
            {!photo && (
              <button type="button" className="run-link" disabled={busy} onClick={() => send({ action: "delivered", note })}>
                Handed it over in person, no photo
              </button>
            )}
          </div>
        )}

        {mode === "fail" && (
          <div className="run-panel">
            <fieldset className="run-reasons">
              <legend>What happened?</legend>
              {FAIL_REASONS.map(([k, label]) => (
                <label key={k} className={"run-reason" + (reason === k ? " on" : "")}>
                  <input type="radio" name={`reason-${stop.id}`} value={k} checked={reason === k} onChange={() => setReason(k)} />
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>
            <label className="run-field">
              <span>{reason === "other" ? "What happened?" : "Anything the studio should know (optional)"}</span>
              <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Buzzed twice, no answer" />
            </label>
            {error && <p className="run-error" role="alert">{error}</p>}
            <div className="run-actions">
              <button type="button" className="run-btn main" disabled={busy || !reason} onClick={() => send({ action: "failed", reason, note })}>
                {busy ? "Saving…" : "Tell the studio"}
              </button>
              <button type="button" className="run-btn" disabled={busy} onClick={() => { setMode(""); setError(""); }}>Back</button>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

/* The courier's run: the stops in order, done ones at the bottom. */
export default function CourierRun({ token, run, stops, studio }) {
  const router = useRouter();
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState("");
  const todo = stops.filter((s) => s.status === "pending");
  const done = stops.filter((s) => s.status !== "pending");
  const delivered = done.filter((s) => s.status === "delivered").length;
  const route = mapsRouteUrl(todo.map((s) => s.address));
  const number = new Map(stops.map((s, i) => [s.id, i + 1]));
  const studioTel = telHref(studio.phone);

  async function start() {
    setStarting(true);
    setStartError("");
    const r = await post(token, { action: "start" });
    setStarting(false);
    if (!r.ok) setStartError(r.data.error || "That didn't save. Tap again.");
    else router.refresh();
  }

  return (
    <>
      <header className="run-head">
        <h1>{run.day}</h1>
        <p>
          {run.name}{run.courier ? ` · ${run.courier}` : ""} · {stops.length} stop{stops.length === 1 ? "" : "s"}
          {done.length ? ` · ${delivered} delivered${done.length > delivered ? `, ${done.length - delivered} not` : ""}` : ""}
        </p>
      </header>

      <div className="run-top">
        {!run.started && todo.length > 0 && (
          <button type="button" className="run-btn main wide" disabled={starting} onClick={start}>
            {starting ? "Saving…" : "Leaving the studio now"}
          </button>
        )}
        {startError && <p className="run-error" role="alert">{startError}</p>}
        {route && (
          <a className="run-btn wide" href={route} target="_blank" rel="noreferrer">
            {todo.length > 10 ? "Next 10 stops in Google Maps" : "All stops in Google Maps"}
          </a>
        )}
        {studioTel && <a className="run-link center" href={studioTel}>Call {studio.name}</a>}
      </div>

      {todo.length === 0 && (
        <div className="run-all-done">
          <h2>All done</h2>
          <p>Every stop is marked. Thank you. The studio sees each one as you go.</p>
        </div>
      )}

      <ol className="run-list">
        {todo.map((s, i) => (
          <Stop key={s.id} stop={s} n={number.get(s.id)} token={token} next={i === 0} onDone={() => router.refresh()} />
        ))}
      </ol>

      {done.length > 0 && (
        <>
          <h2 className="run-done-title">Done</h2>
          <ol className="run-list">
            {done.map((s) => (
              <Stop key={s.id} stop={s} n={number.get(s.id)} token={token} onDone={() => router.refresh()} />
            ))}
          </ol>
        </>
      )}
      <p className="run-foot">Keep this link to yourself: anyone who has it can see these addresses. It stops working the day after the run.</p>
    </>
  );
}
