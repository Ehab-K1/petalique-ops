import { ACTIVITY_LABEL, OUTCOME_LABEL } from "@/lib/crm-constants";

/* Merged timeline: sales touches (calls, emails, notes) + audit trail (stage moves, edits). */
export default function Timeline({ activities = [], audit = [], empty = "Nothing logged yet." }) {
  const items = [
    ...activities.map((a) => ({
      at: a.occurred_at, key: `s${a.id}`,
      title: <><strong>{ACTIVITY_LABEL[a.type] || a.type}</strong>{a.outcome ? ` · ${OUTCOME_LABEL[a.outcome] || a.outcome}` : ""}{a.owner_name ? <span className="muted"> — {a.owner_name}</span> : null}</>,
      body: [a.subject, a.notes].filter(Boolean).join(" — "),
      next: a.next_action,
    })),
    ...audit.map((a) => ({
      at: a.created_at, key: `a${a.id}`,
      title: <><strong>{a.user_name}</strong> {a.summary}</>,
    })),
  ].sort((x, y) => new Date(y.at) - new Date(x.at));
  if (!items.length) return <div className="empty" style={{ padding: "10px 0" }}>{empty}</div>;
  return (
    <div className="timeline">
      {items.slice(0, 80).map((i) => (
        <div className="tl-item" key={i.key}>
          <div className="tl-text">{i.title}</div>
          {i.body && <div className="tl-text" style={{ color: "var(--ink)", whiteSpace: "pre-wrap", marginTop: 2 }}>{i.body.length > 600 ? i.body.slice(0, 600) + "…" : i.body}</div>}
          {i.next && <div className="tl-time">Next: {i.next}</div>}
          <div className="tl-time">{new Date(i.at).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</div>
        </div>
      ))}
    </div>
  );
}
