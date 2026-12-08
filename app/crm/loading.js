import { BRAND } from "@/lib/brand";

/* Shown instantly while a Sales CRM page loads its data (keeps the app frame steady). */
export default function Loading() {
  return (
    <>
      <div className="sheet-bg" aria-hidden="true" />
      <aside className="sidebar" aria-hidden="true">
        <div className="side-brand">
          <div className="side-brand-name">{BRAND.name}</div>
          <div className="side-brand-sub">{BRAND.sub}</div>
        </div>
      </aside>
      <header className="topbar" aria-hidden="true"><div className="topbar-inner" /></header>
      <div className="page" aria-busy="true" aria-live="polite">
        <div className="skel skel-title" />
        <div className="skel skel-sub" />
        <div className="kpis">{[0, 1, 2, 3].map((i) => <div key={i} className="card kpi"><div className="skel skel-line" /><div className="skel skel-big" /></div>)}</div>
        <div className="card"><div className="skel skel-line" /><div className="skel skel-line" /><div className="skel skel-line short" /></div>
      </div>
    </>
  );
}
