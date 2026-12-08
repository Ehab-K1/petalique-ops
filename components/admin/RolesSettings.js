"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "../client";
import { IconCheck } from "../icons";

const ROLE_COLS = [
  ["manager", "Managers"],
  ["staff", "Staff"],
];

/* Who can do what. Admins always can; switches save as you flip them. */
export default function RolesSettings({ perms: initial, defs, holders }) {
  const router = useRouter();
  const [perms, setPerms] = useState(initial);
  const [busy, setBusy] = useState(null);

  async function save(body, okText, revert) {
    const res = await fetch("/api/settings", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ permissions: body }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (res.ok) {
      setPerms(d.permissions);
      toast(okText);
      router.refresh();
    } else {
      if (revert) setPerms(revert);
      toast(d.error || "Couldn't save. Try again.", "err");
    }
  }

  function flip(role, key, label) {
    const before = perms;
    const on = !perms[role][key];
    const next = { ...perms, [role]: { ...perms[role], [key]: on } };
    setPerms(next);
    setBusy(`${role}:${key}`);
    const who = role === "manager" ? "managers" : "staff";
    save({ [role]: { [key]: on } }, `${label}: ${on ? "on" : "off"} for ${who}`, before);
  }

  const names = (role) => holders[role]?.length ? holders[role].join(", ") : "Nobody yet";

  return (
    <>
      <section className="card admin-card">
        <div className="card-title">
          What each role can do
          <span className="spacer" />
          <button type="button" className="link-btn" onClick={() => save("defaults", "Back to the starting setup")}>Reset to the starting setup</button>
        </div>
        <div className="table-wrap">
          <table className="dtable perm-table">
            <thead>
              <tr>
                <th>Permission</th>
                <th className="perm-col">
                  Admins
                  <div className="perm-who" title={names("admin")}>{names("admin")}</div>
                </th>
                {ROLE_COLS.map(([role, label]) => (
                  <th className="perm-col" key={role}>
                    {label}
                    <div className="perm-who" title={names(role)}>{names(role)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {defs.map(([key, label, desc]) => (
                <tr key={key}>
                  <td>
                    <strong>{label}</strong>
                    <div className="sub">{desc}</div>
                  </td>
                  <td className="perm-col" data-role="Admins">
                    <span className="perm-always" title="Admins can always do this"><IconCheck size={15} /></span>
                  </td>
                  {ROLE_COLS.map(([role, roleLabel]) => (
                    <td className="perm-col" key={role} data-role={roleLabel}>
                      <button type="button" role="switch" aria-checked={!!perms[role][key]}
                        aria-label={`${roleLabel}: ${label}`}
                        className={"switch" + (perms[role][key] ? " on" : "")}
                        disabled={busy === `${role}:${key}`}
                        onClick={() => flip(role, key, label)} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="admin-foot">
          Changes apply the next time someone opens a page. Every change is written to the <Link className="link-green" href="/audit?area=settings">audit log</Link>.
        </p>
      </section>

      <section className="card admin-card admin-note">
        <div>
          <div className="card-title">In the Sales CRM</div>
          <p className="muted">
            Whether staff see every lead or only their own, and whether they can export the sales book, is set with the
            rest of the sales settings.
          </p>
        </div>
        <Link className="btn btn-ghost btn-sm" href="/crm/settings">Open sales settings</Link>
      </section>
    </>
  );
}
