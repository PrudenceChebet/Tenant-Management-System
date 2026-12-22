import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api } from "../lib/api.js";
import { formatDate, kes } from "../lib/format.js";
import { Alert, Spinner } from "../components/ui.jsx";
import { Statement } from "./MoveOutPage.jsx";

// A finished move-out's final statement, ready to print or save as PDF.
export default function StatementPage() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/move-outs/${id}`)
      .then(setData)
      .catch((err) => setError(err.message));
  }, [id]);

  if (!data) return error ? <Alert>{error}</Alert> : <Spinner />;
  const m = data.moveOut;
  const owes = m.balance < 0;

  return (
    <div className="space-y-4">
      <Link to="/properties" className="inline-block text-sm font-medium text-brand-700 print:hidden">
        ← Properties
      </Link>
      <div className="card space-y-3 p-5">
        <div>
          <p className="text-xs font-semibold tracking-wide text-muted uppercase">Move-out statement</p>
          <h1 className="text-xl font-bold">
            {m.unit.property.name}, Unit {m.unit.label}
          </h1>
          <p className="text-sm text-muted">
            {m.tenant.name} · {m.tenant.email}
          </p>
          <p className="text-sm text-muted">
            Started {formatDate(m.startedAt)} · Finished {formatDate(m.completedAt)}
          </p>
        </div>
        <Statement data={{ deposit: m.deposit, repairCharges: data.repairCharges, moveOut: m, balance: m.balance }} />
        <p className={`rounded-xl p-3 font-semibold ${owes ? "bg-red-50 text-red-900" : "bg-emerald-50 text-emerald-900"}`}>
          {owes ? `Balance owed by the tenant: ${kes(-m.balance)}` : `Refund due to the tenant: ${kes(m.balance)}`}
        </p>
        {m.addedToRent > 0 && <p className="text-xs text-muted">{kes(m.addedToRent)} of repair charges were collected with rent and are not part of the deposit.</p>}
        <div>
          <p className="text-sm font-semibold">Inspection</p>
          <p className="text-sm whitespace-pre-wrap">{m.inspectionNotes}</p>
        </div>
        <p className="text-xs text-muted">Payments and refunds are made outside the app.</p>
      </div>
      <button className="btn btn-secondary w-full print:hidden" onClick={() => window.print()}>
        Print or save as PDF
      </button>
    </div>
  );
}
