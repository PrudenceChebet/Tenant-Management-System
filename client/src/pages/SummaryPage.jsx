import { useEffect, useState } from "react";
import { api } from "../lib/api.js";
import { PRIORITY, kes } from "../lib/format.js";
import { Alert, Spinner } from "../components/ui.jsx";

// Satisfaction summary: how happy tenants are with repairs, how often jobs
// are reopened or disputed, and how fast each priority gets fixed.
export default function SummaryPage() {
  const [s, setS] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/stats")
      .then(setS)
      .catch((err) => setError(err.message));
  }, []);

  if (!s) return error ? <Alert>{error}</Alert> : <Spinner />;
  const maxCount = Math.max(1, ...s.ratingCounts);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Summary</h1>

      <div className="grid grid-cols-2 gap-2">
        <Tile label="Average rating" value={s.averageRating != null ? `${s.averageRating} / 5` : "None yet"} note={`${s.ratings} rated job${s.ratings === 1 ? "" : "s"}`} />
        <Tile label="Finished jobs" value={s.finished} note={`${s.open} still open, ${s.total} in all`} />
        <Tile label="Reopened" value={s.reopened} note="Tenant said not fixed" />
        <Tile label="Disputed" value={s.disputed} note="Quote or fix disputed" />
      </div>

      <section className="card space-y-2 p-4">
        <h2 className="font-semibold">Ratings</h2>
        {[5, 4, 3, 2, 1].map((n) => (
          <div key={n} className="flex items-center gap-2 text-sm">
            <span className="w-10 shrink-0 tabular-nums text-amber-600">{n} ★</span>
            <div className="h-3 flex-1 rounded-full bg-ground">
              <div className="h-3 rounded-full bg-amber-400" style={{ width: `${(100 * s.ratingCounts[n - 1]) / maxCount}%` }} />
            </div>
            <span className="w-6 shrink-0 text-right tabular-nums text-muted">{s.ratingCounts[n - 1]}</span>
          </div>
        ))}
      </section>

      <section className="card p-4">
        <h2 className="font-semibold">Time to fix</h2>
        <p className="mb-2 text-sm text-muted">From the report to the tenant confirming the fix, for finished jobs.</p>
        <dl className="divide-y divide-line">
          {["HIGH", "MEDIUM", "LOW"].map((p) => (
            <div key={p} className="flex items-center justify-between gap-3 py-2 text-sm">
              <dt className="flex items-center gap-2">
                <span className={`size-2.5 rounded-full ${PRIORITY[p].dot}`} />
                {PRIORITY[p].label}
              </dt>
              <dd className="tabular-nums">
                {s.timeToFix[p].averageHours == null ? (
                  <span className="text-muted">No finished jobs</span>
                ) : (
                  <>
                    <strong>{hoursText(s.timeToFix[p].averageHours)}</strong>
                    <span className="text-muted"> · {s.timeToFix[p].jobs} job{s.timeToFix[p].jobs === 1 ? "" : "s"}</span>
                  </>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="grid grid-cols-2 gap-2">
        <Tile label="Tenant charges" value={kes(s.tenantCharges.total)} note={`${s.tenantCharges.count} charge${s.tenantCharges.count === 1 ? "" : "s"}`} />
        <Tile label="AI priority kept" value={s.aiKept != null ? `${s.aiKept}%` : "None yet"} note="Landlord didn't change it" />
      </div>
    </div>
  );
}

function hoursText(h) {
  return h < 48 ? `${Math.round(h)} hours` : `${Math.round((h / 24) * 10) / 10} days`;
}

function Tile({ label, value, note }) {
  return (
    <div className="card px-3.5 py-3">
      <p className="text-xs font-semibold text-muted">{label}</p>
      <p className="mt-0.5 text-xl font-bold tabular-nums">{value}</p>
      <p className="text-xs text-muted">{note}</p>
    </div>
  );
}
