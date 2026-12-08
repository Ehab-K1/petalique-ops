import { BloomMark } from "@/components/ui";

/* Shown instantly while a Sales CRM page loads its data (keeps the app frame steady). */
export default function Loading() {
  return (
    <>
      <aside className="sidebar" aria-hidden="true">
        <div className="side-brand">
          <BloomMark size={28} light />
          <div><div className="side-brand-name">Petalique Flora</div><div className="side-brand-sub">Studio OS</div></div>
        </div>
      </aside>
      <header className="topbar" aria-hidden="true" />
      <div className="page" style={{ maxWidth: 1240 }} aria-busy="true" aria-live="polite">
        <div className="skel skel-title" />
        <div className="skel skel-sub" />
        <div className="kpis">{[0, 1, 2, 3].map((i) => <div key={i} className="card kpi"><div className="skel skel-line" /><div className="skel skel-big" /></div>)}</div>
        <div className="card"><div className="skel skel-line" /><div className="skel skel-line" /><div className="skel skel-line short" /></div>
      </div>
    </>
  );
}
