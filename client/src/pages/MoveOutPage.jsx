import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, errorText } from "../lib/api.js";
import { useAuth } from "../lib/auth.jsx";
import { METHOD_LABEL, STATUS, formatDate, kes } from "../lib/format.js";
import { Alert, Spinner } from "../components/ui.jsx";

// Move-out for one unit: settle what's open, inspect against the condition
// record, charge any damage, then complete it to get the final statement.
export default function MoveOutPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const isLandlord = user.role === "LANDLORD";
  const navigate = useNavigate();
  const [data, setData] = useState(undefined); // undefined: loading, null: none in progress
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api(`/units/${id}/move-out`));
      setError("");
    } catch (err) {
      if (err.status === 404) setData(null);
      else setError(errorText(err));
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  async function run(call, after = load) {
    setBusy(true);
    setError("");
    try {
      const result = await call();
      await after(result);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (data === undefined) return error ? <Alert>{error}</Alert> : <Spinner />;

  if (data === null) {
    return (
      <div className="space-y-4">
        <BackLink />
        <h1 className="text-2xl font-bold">Move-out</h1>
        {error && <Alert>{error}</Alert>}
        <div className="card space-y-3 p-4">
          <p className="text-sm">
            Starting a move-out lets you check the unit against its condition record, charge any damage to the deposit, and finish with a
            final statement. The tenant is told by notification.
          </p>
          {isLandlord ? (
            <button className="btn btn-primary w-full" disabled={busy} onClick={() => run(() => api(`/units/${id}/move-out`, { method: "POST" }))}>
              Start move-out
            </button>
          ) : (
            <p className="text-sm text-muted">No move-out is in progress for this unit.</p>
          )}
        </div>
      </div>
    );
  }

  const owes = data.balance < 0;

  return (
    <div className="space-y-4">
      <BackLink />
      <div>
        <h1 className="text-2xl font-bold">Move-out</h1>
        <p className="text-sm text-muted">
          {data.tenant?.name} · started {formatDate(data.moveOut.startedAt)}
        </p>
      </div>
      {error && <Alert>{error}</Alert>}

      <section className="card space-y-2 p-4">
        <h2 className="font-semibold">1. Settle what's open</h2>
        {data.blockers.length === 0 ? (
          <p className="text-sm text-emerald-800">Nothing is waiting for an answer.</p>
        ) : (
          <>
            <p className="text-sm text-muted">These must be answered by the tenant or settled by the verifier before the move-out can finish.</p>
            <ul className="space-y-1.5">
              {data.blockers.map((b) => (
                <li key={b.id}>
                  <Link to={`/requests/${b.id}`} className="flex items-center justify-between gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm">
                    <span className="font-medium text-red-900">{b.title}</span>
                    <span className="text-xs text-red-800">{STATUS[b.status].label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        {data.stillOpen.length > 0 && (
          <p className="text-xs text-muted">
            {data.stillOpen.length} other open job{data.stillOpen.length === 1 ? "" : "s"} will stay with the unit for you to finish.
          </p>
        )}
      </section>

      <section className="card space-y-2 p-4">
        <h2 className="font-semibold">2. Check the condition record</h2>
        {data.conditionNotes.length === 0 ? (
          <p className="text-sm text-muted">Nothing has been noted for this unit.</p>
        ) : (
          <ul className="space-y-1.5">
            {data.conditionNotes.slice(0, 8).map((n) => (
              <li key={n.id} className="rounded-xl bg-ground px-3 py-2 text-sm">
                {n.note}
                <span className="block text-xs text-muted">{formatDate(n.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
        <Link to={`/units/${id}/condition`} className="text-sm font-medium text-brand-700">
          Full condition record
        </Link>
      </section>

      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">3. Damage found at the inspection</h2>
        {data.moveOut.charges.length > 0 && (
          <ul className="divide-y divide-line text-sm">
            {data.moveOut.charges.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 py-2">
                <span>{c.reason}</span>
                <span className="flex shrink-0 items-center gap-3">
                  <strong className="tabular-nums">{kes(c.amount)}</strong>
                  {isLandlord && (
                    <button
                      className="text-xs font-medium text-red-700"
                      disabled={busy}
                      onClick={() => run(() => api(`/units/${id}/move-out/charges/${c.id}`, { method: "DELETE" }))}
                    >
                      Remove
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        {isLandlord && <DamageForm busy={busy} onAdd={(body) => run(() => api(`/units/${id}/move-out/charges`, { method: "POST", body }))} />}
      </section>

      <section className="card space-y-2 p-4">
        <h2 className="font-semibold">Statement so far</h2>
        <Statement data={data} />
        <p className={`rounded-xl p-3 text-sm font-semibold ${owes ? "bg-red-50 text-red-900" : "bg-emerald-50 text-emerald-900"}`}>
          {owes ? `The tenant owes ${kes(-data.balance)} more than the deposit.` : `Refund due to the tenant: ${kes(data.balance)}`}
        </p>
      </section>

      {isLandlord && (
        <CompleteForm
          busy={busy}
          blocked={data.blockers.length > 0}
          onComplete={(inspectionNotes) =>
            run(
              () => api(`/units/${id}/move-out/complete`, { method: "POST", body: { inspectionNotes } }),
              (result) => navigate(`/statements/${result.moveOut.id}`, { replace: true }),
            )
          }
          onCancel={() => run(() => api(`/units/${id}/move-out/cancel`, { method: "POST" }), () => navigate("/properties"))}
        />
      )}
    </div>
  );
}

// Deposit, repair charges, inspection charges and what's left.
export function Statement({ data }) {
  return (
    <dl className="divide-y divide-line text-sm">
      <Row label="Deposit held" value={kes(data.deposit)} />
      {data.repairCharges.map((c) => (
        <Row
          key={c.id}
          label={`Repair: ${c.request?.title ?? c.reason}`}
          note={METHOD_LABEL[c.method]}
          value={c.method === "DEPOSIT" ? `- ${kes(c.amount)}` : kes(c.amount)}
          muted={c.method !== "DEPOSIT"}
        />
      ))}
      {(data.moveOut.charges ?? []).map((c) => (
        <Row key={`m${c.id}`} label={`Damage: ${c.reason}`} note="Found at the inspection" value={`- ${kes(c.amount)}`} />
      ))}
      <Row label="Deposit left" value={kes(data.balance)} strong />
    </dl>
  );
}

function Row({ label, note, value, strong = false, muted = false }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2">
      <dt className={strong ? "font-semibold" : ""}>
        {label}
        {note && <span className="block text-xs text-muted">{note}</span>}
      </dt>
      <dd className={`shrink-0 tabular-nums ${strong ? "font-bold" : ""} ${muted ? "text-muted" : ""}`}>{value}</dd>
    </div>
  );
}

function DamageForm({ busy, onAdd }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        await onAdd({ amount: Number(amount), reason: reason.trim() });
        setAmount("");
        setReason("");
      }}
      className="space-y-2 border-t border-line pt-3"
    >
      <input id="damage-reason" className="input py-2" placeholder="What's damaged? e.g. Broken towel rail" maxLength={200} required value={reason} onChange={(e) => setReason(e.target.value)} />
      <div className="flex gap-2">
        <input id="damage-amount" className="input py-2" type="number" min="1" step="1" inputMode="numeric" placeholder="Cost in KES" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        <button className="btn btn-secondary shrink-0 py-2 text-sm" disabled={busy}>
          Add charge
        </button>
      </div>
    </form>
  );
}

function CompleteForm({ busy, blocked, onComplete, onCancel }) {
  const [notes, setNotes] = useState("");
  const [cancelling, setCancelling] = useState(false);
  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-semibold">4. Finish</h2>
      <label htmlFor="inspection-notes" className="block text-sm font-medium">
        What did the inspection find?
      </label>
      <textarea
        id="inspection-notes"
        className="input min-h-20"
        placeholder="e.g. Unit clean, keys returned, towel rail broken"
        maxLength={1000}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
      <p className="text-xs text-muted">Finishing saves the final statement, closes the tenant's account and marks the unit vacant.</p>
      <button className="btn btn-primary w-full" disabled={busy || blocked || notes.trim().length < 5} onClick={() => onComplete(notes.trim())}>
        {blocked ? "Settle the open items first" : "Finish move-out"}
      </button>
      {cancelling ? (
        <div className="flex gap-2">
          <button className="btn btn-danger flex-1" disabled={busy} onClick={onCancel}>
            Yes, cancel the move-out
          </button>
          <button className="btn btn-secondary" onClick={() => setCancelling(false)}>
            Keep it
          </button>
        </div>
      ) : (
        <button className="w-full text-sm font-medium text-muted" onClick={() => setCancelling(true)}>
          The tenant is staying? Cancel the move-out
        </button>
      )}
    </section>
  );
}

function BackLink() {
  return (
    <Link to="/properties" className="inline-block text-sm font-medium text-brand-700">
      ← Properties
    </Link>
  );
}
