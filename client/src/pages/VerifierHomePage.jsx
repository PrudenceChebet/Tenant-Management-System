import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../lib/api.js";
import { categoryLabel, timeAgo } from "../lib/format.js";
import { Alert, EmptyState, PriorityChip, Spinner, StatusChip } from "../components/ui.jsx";

// The verifier's follow-up queue: jobs that need an independent check.
// The API decides what goes in it and why (disputes, "not fixed", no reply
// from the tenant, low ratings, overdue jobs).
export default function VerifierHomePage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await api("/verifier/queue"));
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
    const onFocus = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onFocus);
    return () => document.removeEventListener("visibilitychange", onFocus);
  }, [load]);

  if (!data) return error ? <Alert>{error}</Alert> : <Spinner />;

  const decide = data.items.filter((i) => i.reasons.some((r) => r.action));
  const followUp = data.items.filter((i) => !i.reasons.some((r) => r.action));

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Follow-ups</h1>
      {error && <Alert>{error}</Alert>}

      {data.items.length === 0 && <EmptyState title="Nothing to follow up">Every job is on track. New items appear here by themselves.</EmptyState>}

      {decide.length > 0 && (
        <Section title="Needs your decision" hint="The tenant and landlord disagree, or the tenant hasn't answered. Check, then decide.">
          {decide.map((item) => (
            <QueueCard key={item.request.id} item={item} />
          ))}
        </Section>
      )}

      {followUp.length > 0 && (
        <Section title="Follow up" hint="Call or visit, then log what you found. It leaves this list once you log a follow-up.">
          {followUp.map((item) => (
            <QueueCard key={item.request.id} item={item} />
          ))}
        </Section>
      )}

      <p className="text-xs text-muted">
        Overdue means still waiting after 24 hours (high), 3 days (medium) or 7 days (low). No reply means the tenant hasn't confirmed or
        rejected finished work within {Math.round(data.rules.noReplyHours / 24)} days.
      </p>
    </div>
  );
}

function Section({ title, hint, children }) {
  return (
    <section className="space-y-2.5">
      <h2 className="text-sm font-semibold tracking-wide text-muted uppercase">{title}</h2>
      <p className="text-sm text-muted">{hint}</p>
      {children}
    </section>
  );
}

function QueueCard({ item }) {
  const r = item.request;
  return (
    <Link to={`/requests/${r.id}`} className="card block px-4 py-3.5 transition hover:border-brand-600">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 font-semibold leading-snug">{r.title}</p>
        <PriorityChip priority={r.priority} />
      </div>
      <p className="mt-0.5 text-sm text-muted">
        {categoryLabel(r.category)} · {r.unit.property.name}, {r.unit.label} · {r.tenant.name}
      </p>
      <ul className="mt-2 space-y-1">
        {item.reasons.map((reason) => (
          <li key={reason.kind} className={`text-sm font-medium ${reason.action ? "text-red-800" : "text-amber-800"}`}>
            {reason.text}
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-center justify-between gap-2">
        <StatusChip status={r.status} />
        <span className="text-xs text-muted">
          {item.lastFollowUpAt ? `Last follow-up ${timeAgo(item.lastFollowUpAt)}` : `Reported ${timeAgo(r.reportedAt)}`}
        </span>
      </div>
    </Link>
  );
}
