"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "../client";

const REQUIRE = [
  ["none", "Nobody", "Everyone can choose for themselves."],
  ["admins", "Admins", "The minimum for an account that can manage people and download everything."],
  ["managers", "Admins and managers", "Also protects the accounts that see every lead and the money reports."],
  ["everyone", "Everyone", "The strongest: a stolen password alone never opens the studio's data."],
];

const needs = (role, req) => req === "everyone" || (req === "managers" && role !== "staff") || (req === "admins" && role === "admin");

/* Settings → Security: who must use two-step sign-in, "keep me signed in", and what's automatic. */
export default function SecuritySettings({ policy: initial, people }) {
  const router = useRouter();
  const [policy, setPolicy] = useState(initial);
  const [busy, setBusy] = useState(false);

  async function save(patch, ok) {
    const before = policy;
    setPolicy({ ...policy, ...patch });
    setBusy(true);
    const res = await fetch("/api/settings", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ security: patch }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) { setPolicy(d.security); toast(ok); router.refresh(); }
    else { setPolicy(before); toast(d.error || "Couldn't save. Try again.", "err"); }
  }

  // people it's on for first, then the ones it's needed for, then everyone else
  const rank = (p) => (p.has2fa ? 0 : needs(p.role, policy.require2fa) ? 1 : 2);
  const active = people.filter((p) => p.active).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const missing = active.filter((p) => !p.has2fa && needs(p.role, policy.require2fa));
  const on = active.filter((p) => p.has2fa).length;

  return (
    <>
      <section className="card admin-card">
        <div className="card-title">
          Two-step sign-in
          <small>{on} of {active.length} people use it</small>
        </div>
        <p className="settings-lede">
          After the password, a 6-digit code from an authenticator app on the person's phone. Who has to use it:
        </p>
        <div className="role-pick require-pick" role="radiogroup" aria-label="Who needs two-step sign-in">
          {REQUIRE.map(([k, label, desc]) => (
            <label key={k} className={"role-opt" + (policy.require2fa === k ? " on" : "") + (busy ? " disabled" : "")}>
              <input type="radio" name="require2fa" value={k} checked={policy.require2fa === k} disabled={busy}
                onChange={() => save({ require2fa: k }, `Two-step sign-in: required for ${label.toLowerCase()}`)} />
              <span className="role-opt-name">{label}</span>
              <span className="role-opt-desc">{desc}</span>
            </label>
          ))}
        </div>
        {missing.length > 0 && (
          <p className="admin-foot warn-line">
            {missing.map((p) => p.name).join(", ")} {missing.length === 1 ? "hasn't" : "haven't"} set it up yet, so{" "}
            {missing.length === 1 ? "they'll be" : "they'll each be"} walked through it at their next sign-in.
          </p>
        )}
        <div className="twostep-head">Who uses it today</div>
        <ul className="twostep-list">
          {active.map((p) => (
            <li key={p.id}>
              <span className={"status " + (p.has2fa ? "st-active" : needs(p.role, policy.require2fa) ? "st-fail" : "st-off")}><i />{p.name}</span>
              <span className="muted">{p.has2fa ? "On" : needs(p.role, policy.require2fa) ? "Needed at next sign-in" : "Off"}</span>
            </li>
          ))}
        </ul>
        <p className="admin-foot">
          Lost phone? From <Link className="link-green" href="/team">Team</Link>, use “Reset two-step sign-in” on that person.
          If you're the only admin and lose both your phone and your recovery codes, see “Locked out” in SECURITY.md.
        </p>
      </section>

      <section className="card admin-card">
        <div className="card-title">Staying signed in</div>
        <div className="toggle-row">
          <div>
            <div className="toggle-name">Offer “Keep me signed in”</div>
            <div className="muted toggle-desc">
              Lets people stay signed in for up to 30 days on their own phone or computer (ending after 7 days without use).
              Without it, sign-ins end after 12 hours, or 2 hours without use. Turn it off if the team shares devices.
            </div>
          </div>
          <button type="button" role="switch" aria-checked={policy.allowRemember} aria-label="Offer Keep me signed in"
            className={"switch" + (policy.allowRemember ? " on" : "")} disabled={busy}
            onClick={() => save({ allowRemember: !policy.allowRemember }, policy.allowRemember ? "“Keep me signed in” is off" : "“Keep me signed in” is on")} />
        </div>
      </section>

      <section className="card admin-card">
        <div className="card-title">What the app does on its own</div>
        <ul className="auto-list">
          <li><strong>Passwords:</strong> at least 15 characters (8 with two-step sign-in), checked against passwords leaked in data breaches. Stored only as slow, salted hashes (bcrypt).</li>
          <li><strong>Wrong passwords:</strong> 8 misses for one email from one network locks it for 15 minutes; many misses from one network, or for one email from many networks, are blocked too.</li>
          <li><strong>Temporary passwords:</strong> anyone given a password by an admin chooses their own at their first sign-in.</li>
          <li><strong>Sessions:</strong> kept on the server, so signing out, turning access off or changing a password ends them at once. People can see and end their own sessions under Your account.</li>
          <li><strong>Browser protections:</strong> only the app's own scripts can run, other sites can't submit forms to it or frame it, and every connection is encrypted.</li>
          <li><strong>Records:</strong> every sign-in attempt and every change is in the <Link className="link-green" href="/audit">audit log</Link>; sign-in records are kept 24 months.</li>
        </ul>
      </section>
    </>
  );
}
