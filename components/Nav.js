"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import CommandPalette from "./CommandPalette";
import NotificationBell from "./NotificationBell";
import LiveSync from "./LiveSync";
import ThemeSwitch from "./ThemeSwitch";
import QuickAdd from "./QuickAdd";
import { BRAND } from "@/lib/brand";
import {
  IconDashboard, IconFlower, IconFile, IconBanknote, IconUsers, IconUser,
  IconLeaf, IconClipboard, IconReceipt, IconChart, IconSettings,
  IconExternal, IconLogout, IconPlus,
  IconTarget, IconKanban, IconHeart, IconContacts, IconActivity, IconChecklist,
  IconSignature, IconCalculator, IconChevronRight, IconHistory,
} from "./icons";

/* Sidebar groups. Each group (except the first) can be folded; the choice is
   remembered per browser, and the group holding the current page always opens. */
const GROUPS = [
  {
    key: "home",
    label: null,
    links: [{ href: "/", label: "Today", icon: IconDashboard }],
  },
  {
    key: "studio",
    label: "Studio",
    links: [
      { href: "/orders", label: "Orders", icon: IconFlower },
      { href: "/invoices", label: "Invoices & quotes", icon: IconFile },
      { href: "/payments", label: "Payments", icon: IconBanknote },
      { href: "/customers", label: "Customers", icon: IconUsers },
      { href: "/inventory", label: "Inventory", icon: IconLeaf },
      { href: "/planner", label: "Planner", icon: IconClipboard },
      { href: "/expenses", label: "Expenses", icon: IconReceipt, perm: "expenses.manage" },
    ],
  },
  {
    key: "crm",
    label: "Sales",
    links: [
      { href: "/crm", label: "Sales overview", icon: IconTarget, exact: true },
      { href: "/crm/b2b", label: "B2B pipeline", icon: IconKanban },
      { href: "/crm/b2c", label: "B2C pipeline", icon: IconHeart },
      { href: "/crm/leads", label: "Leads & prospects", icon: IconContacts, also: ["/crm/accounts", "/crm/contacts", "/crm/opportunities"] },
      { href: "/crm/activities", label: "Outreach log", icon: IconActivity },
      { href: "/crm/tasks", label: "Tasks & follow-ups", icon: IconChecklist },
      { href: "/crm/contracts", label: "Contracts & POs", icon: IconSignature, also: ["/crm/po"] },
      { href: "/crm/pricing", label: "Pricing", icon: IconCalculator },
    ],
  },
  {
    key: "more",
    label: "Reports & admin",
    closed: true,
    links: [
      { href: "/reports", label: "Reports", icon: IconChart, perm: ["reports.sales", "reports.finance", "reports.team"] },
      { href: "/team", label: "Team", icon: IconUser, admin: true },
      { href: "/audit", label: "Audit log", icon: IconHistory, perm: "audit.view" },
      { href: "/settings", label: "Settings", icon: IconSettings, admin: true },
    ],
  },
];

const NAV_KEY = "pf-nav-groups";

/* A link with a permission shows when the role has it (any of them, for a list) */
function allowedLink(user, perm) {
  if (!user) return !perm;          // while a page loads, only links everyone has
  if (!perm || user.role === "admin" || !user.perms) return true;
  return (Array.isArray(perm) ? perm : [perm]).some((k) => user.perms[k]);
}

const QUICK_ADD = [
  { href: "/crm/leads?new=b2b", label: "New B2B prospect", icon: IconContacts },
  { href: "/crm/leads?new=b2c", label: "New B2C lead", icon: IconHeart },
  { href: "/crm/activities?new=1", label: "Log a call / message", icon: IconActivity },
  { href: "/crm/tasks?new=1", label: "New task", icon: IconChecklist },
  { href: "/orders?new=1", label: "New order", icon: IconFlower },
  { href: "/invoices?new=1", label: "New invoice / quote", icon: IconFile },
  { href: "/payments?new=1", label: "Record payment", icon: IconBanknote },
  { href: "/customers?new=1", label: "Add customer", icon: IconUsers },
  { href: "/expenses?new=1", label: "Log expense", icon: IconReceipt },
];

/*
 * user = null draws the frame only, for the loading screens (components/Skeleton.js):
 * the same rail and top edge, minus anything that needs to know who is signed in.
 */
export default function Nav({ user = null }) {
  const pathname = usePathname();
  const router = useRouter();
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [folded, setFolded] = useState(() =>
    Object.fromEntries(GROUPS.map((g) => [g.key, !!g.closed])));

  useEffect(() => { setDrawer(false); }, [pathname]);

  // Remembered fold state (per browser). Storage can be unavailable — then the defaults stay.
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(NAV_KEY) || "null");
      if (saved && typeof saved === "object") setFolded((f) => ({ ...f, ...saved }));
    } catch { /* ignore */ }
  }, []);

  function toggleGroup(key) {
    setFolded((f) => {
      const next = { ...f, [key]: !f[key] };
      try { window.localStorage.setItem(NAV_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }

  useEffect(() => {
    function onKey(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  function isActive(href, exact, also) {
    if (also && also.some((p) => pathname.startsWith(p))) return true;
    if (href === "/" || exact) {
      if (href === "/crm") return pathname === "/crm" || ["/crm/team", "/crm/retention", "/crm/reports", "/crm/settings"].some((p) => pathname.startsWith(p));
      return pathname === href;
    }
    return pathname === href || pathname.startsWith(href + "/");
  }

  const sidebarBody = (
    <>
      <Link href="/" className="side-brand" aria-label={`${BRAND.name} ${BRAND.sub} — Today`}>
        <div className="side-brand-name">{BRAND.name}</div>
        <div className="side-brand-sub">{BRAND.sub}</div>
      </Link>
      <GlassNav>
        {GROUPS.map((g) => {
          const links = g.links.filter((l) => (!l.admin || user?.role === "admin") && allowedLink(user, l.perm));
          if (links.length === 0) return null;
          const holdsActive = links.some((l) => isActive(l.href, l.exact, l.also));
          const open = !g.label || holdsActive || !folded[g.key];
          return (
            <div className={"side-group" + (open ? " open" : "")} key={g.key}>
              {g.label && (
                <button type="button" className="side-group-label side-group-toggle"
                  aria-expanded={open} onClick={() => toggleGroup(g.key)}
                  disabled={holdsActive} title={holdsActive ? undefined : open ? `Fold ${g.label}` : `Show ${g.label}`}>
                  {g.label}
                  <IconChevronRight size={13} className="chev" />
                </button>
              )}
              {open && links.map((l) => {
                const Ic = l.icon;
                return (
                  <Link key={l.href} href={l.href}
                    className={"side-link" + (isActive(l.href, l.exact, l.also) ? " active" : "")}>
                    <span className="side-icon"><Ic size={16} /></span>
                    {l.label}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </GlassNav>
      <div className="side-foot">
        <ThemeSwitch />
        <a href="/order" target="_blank" rel="noreferrer" className="side-link side-link-dim">
          <span className="side-icon"><IconExternal size={15} /></span>
          Customer order form
        </a>
        {user ? (
        <div className="side-user">
          <Link href="/account" className={"side-user-btn" + (pathname === "/account" ? " on" : "")} aria-label="Your account">
            <span className="side-avatar" aria-hidden="true">{(user.name || "?").slice(0, 1).toUpperCase()}</span>
            <span className="side-user-meta">
              <span className="side-user-name">{user.name}</span>
              <span className="side-user-role">{{ admin: "Admin", manager: "Manager", staff: "Staff" }[user.role] || user.role}</span>
            </span>
          </Link>
          <button className="side-logout" onClick={logout} title="Sign out" aria-label="Sign out">
            <IconLogout size={14} />
          </button>
        </div>
        ) : (
          <div className="side-user" aria-hidden="true">
            <span className="side-avatar skel" />
            <span className="side-user-meta"><span className="skel skel-line" style={{ width: "70%" }} /></span>
          </div>
        )}
      </div>
    </>
  );

  return (
    <>
      <div className="sheet-bg" aria-hidden="true" />
      <div className="sheet-mask" aria-hidden="true" />
      <aside className="sidebar">{sidebarBody}</aside>

      {drawer && (
        <div className="drawer-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setDrawer(false); }}>
          <aside className="sidebar sidebar-drawer">{sidebarBody}</aside>
        </div>
      )}

      <header className="topbar">
        <div className="topbar-inner">
        <button className="topbar-burger" onClick={() => setDrawer(true)} aria-label="Open menu">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
        <Link href="/" className="topbar-brand">{BRAND.name}</Link>
        <button className="topbar-search" onClick={() => setPalette(true)} aria-label="Search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
            <circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" />
          </svg>
          <span>Search orders, customers, deals…</span>
          <kbd>⌘K</kbd>
        </button>
        <div className="topbar-spacer" />
        {user && <LiveSync />}
        {user && <NotificationBell />}
        <QuickAdd items={QUICK_ADD} />
        </div>
      </header>

      {palette && <CommandPalette onClose={() => setPalette(false)} />}
    </>
  );
}

/*
 * The rail's links, with one pane of frosted glass that glides to whichever link
 * the mouse is over and melts away when it leaves the list. Touch screens never
 * hover, so they keep the plain tap highlight.
 */
function GlassNav({ children }) {
  const nav = useRef(null);
  const [pane, setPane] = useState(null);   // { top, height } or null

  function follow(e) {
    if (e.pointerType === "touch") return;
    const link = e.target.closest?.(".side-link");
    if (!link || !nav.current?.contains(link)) return;
    const next = { top: link.offsetTop, height: link.offsetHeight };
    setPane((p) => (p && p.top === next.top && p.height === next.height && p.on ? p : { ...next, on: true, fresh: !p?.on }));
  }

  return (
    <nav className="side-nav glass-nav" ref={nav}
      onPointerOver={follow}
      onPointerLeave={() => setPane((p) => (p ? { ...p, on: false } : p))}>
      <span aria-hidden="true"
        className={"side-glass" + (pane?.on ? " on" : "") + (pane?.fresh ? " fresh" : "")}
        style={pane ? { transform: `translateY(${pane.top}px)`, height: pane.height } : undefined} />
      {children}
    </nav>
  );
}
