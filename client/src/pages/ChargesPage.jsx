import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../lib/api.js";
import { useAuth } from "../lib/auth.jsx";
import { METHOD_LABEL, formatDate, kes } from "../lib/format.js";
import { Alert, EmptyState, Spinner } from "../components/ui.jsx";

// Repair charges. The tenant sees their deposit and every charge against
// it; the landlord sees every charge in their properties. These are only
// records: the money itself is paid or deducted outside the app.
export default function ChargesPage() {
  const { user } = useAuth();
  const isLandlord = user.role === "LANDLORD";
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await api("/charges"));
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (!data) return error ? <Alert>{error}</Alert> : <Spinner />;

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">{isLandlord ? "Repair charges" : "My charges"}</h1>
      {error && <Alert>{error}</Alert>}

      {!isLandlord && <DepositSummary data={data} />}

      <section className="space-y-2.5">
        {!isLandlord && <h2 className="text-sm font-semibold tracking-wide text-muted uppercase">Charges</h2>}
        {data.charges.length === 0 ? (
          <EmptyState title="No charges">
            {isLandlord ? "No tenant has been charged for a repair yet." : "You haven't been charged for any repairs."}
          </EmptyState>
        ) : (
          data.charges.map((c) => (
            <Link key={c.id} to={`/requests/${c.request.id}`} className="card block px-4 py-3.5 transition hover:border-brand-600">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 font-semibold leading-snug">{c.request.title}</p>
                <p className="shrink-0 font-semibold tabular-nums">{kes(c.amount)}</p>
              </div>
              <p className="mt-1 text-sm text-muted">{c.reason}</p>
              <p className="mt-2 text-xs text-muted">
                {METHOD_LABEL[c.method]} · {formatDate(c.createdAt)}
                {isLandlord && ` · ${c.unit.label}, ${c.tenant.name}`}
              </p>
            </Link>
          ))
        )}
      </section>

      <p className="text-xs text-muted">Charges are records only. Payments and refunds are made outside the app.</p>
    </div>
  );
}

function DepositSummary({ data }) {
  const owed = data.depositLeft < 0;
  return (
    <div className="card p-4">
      <div className="grid grid-cols-2 gap-3">
        <Figure label="Deposit paid" value={kes(data.deposit)} />
        <Figure label="Taken off deposit" value={kes(data.fromDeposit)} />
        <Figure label="Deposit left" value={kes(Math.max(data.depositLeft, 0))} strong />
        <Figure label="Added to rent" value={kes(data.addedToRent)} />
      </div>
      {owed && (
        <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          Charges are {kes(-data.depositLeft)} more than your deposit. Your landlord will ask you to pay this.
        </p>
      )}
      {data.deposit === 0 && (
        <p className="mt-3 text-sm text-muted">Your landlord hasn't recorded a deposit for your unit yet.</p>
      )}
    </div>
  );
}

function Figure({ label, value, strong = false }) {
  return (
    <div>
      <p className="text-xs text-muted">{label}</p>
      <p className={`tabular-nums ${strong ? "text-xl font-bold" : "font-semibold"}`}>{value}</p>
    </div>
  );
}
