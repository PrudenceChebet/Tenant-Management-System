import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { api, errorText } from "../lib/api.js";
import { formatDate, kes } from "../lib/format.js";
import { Alert, EmptyState, Spinner } from "../components/ui.jsx";

// Landlord: properties, their units, and which tenant lives in each.
export default function PropertiesPage() {
  const [properties, setProperties] = useState(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      setProperties((await api("/properties")).properties);
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (!properties) return error ? <Alert>{error}</Alert> : <Spinner />;

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-2xl font-bold">Properties</h1>
        {!adding && (
          <button className="btn btn-primary py-2.5 text-sm" onClick={() => setAdding(true)}>
            Add property
          </button>
        )}
      </div>
      {error && <Alert>{error}</Alert>}
      {adding && <AddProperty onDone={() => { setAdding(false); load(); }} onCancel={() => setAdding(false)} />}
      {properties.length === 0 && !adding && <EmptyState title="No properties yet">Add your first property to get started.</EmptyState>}
      {properties.map((p) => (
        <Property key={p.id} property={p} onChanged={load} />
      ))}
      <Statements />
    </div>
  );
}

// Finished move-outs, newest first.
function Statements() {
  const [moveOuts, setMoveOuts] = useState(null);
  useEffect(() => {
    api("/move-outs")
      .then((d) => setMoveOuts(d.moveOuts))
      .catch(() => setMoveOuts([]));
  }, []);
  if (!moveOuts?.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold tracking-wide text-muted uppercase">Move-out statements</h2>
      {moveOuts.map((m) => (
        <Link key={m.id} to={`/statements/${m.id}`} className="card flex items-center justify-between gap-3 px-4 py-3 hover:border-brand-600">
          <span className="min-w-0">
            <span className="block truncate font-semibold">{m.tenant.name}</span>
            <span className="block text-xs text-muted">
              {m.unit.property.name}, {m.unit.label} · {formatDate(m.completedAt)}
            </span>
          </span>
          <span className={`shrink-0 text-sm font-semibold tabular-nums ${m.balance < 0 ? "text-red-700" : "text-emerald-700"}`}>
            {m.balance < 0 ? `Owes ${kes(-m.balance)}` : `Refund ${kes(m.balance)}`}
          </span>
        </Link>
      ))}
    </section>
  );
}

function AddProperty({ onDone, onCancel }) {
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [error, setError] = useState("");

  async function save(e) {
    e.preventDefault();
    try {
      await api("/properties", { method: "POST", body: { name, location } });
      onDone();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <form onSubmit={save} className="card space-y-3 p-4">
      <p className="font-semibold">New property</p>
      {error && <Alert>{error}</Alert>}
      <input id="prop-name" className="input" placeholder="Name, e.g. Kimathi Court" value={name} onChange={(e) => setName(e.target.value)} required />
      <input id="prop-location" className="input" placeholder="Location, e.g. Nyeri, Kamakwa Road" value={location} onChange={(e) => setLocation(e.target.value)} required />
      <div className="flex gap-2">
        <button className="btn btn-primary flex-1">Save</button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Property({ property: p, onChanged }) {
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const occupied = p.units.filter((u) => u.tenant).length;

  async function addUnit(e) {
    e.preventDefault();
    setError("");
    try {
      await api(`/properties/${p.id}/units`, { method: "POST", body: { label } });
      setLabel("");
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="card overflow-hidden">
      <div className="border-b border-line px-4 py-3">
        <p className="font-semibold">{p.name}</p>
        <p className="text-sm text-muted">
          {p.location} · {occupied} of {p.units.length} units occupied
        </p>
        <VerifierLine property={p} onChanged={onChanged} />
      </div>
      <ul className="divide-y divide-line">
        {p.units.map((u) => (
          <Unit key={u.id} unit={u} onChanged={onChanged} />
        ))}
      </ul>
      <form onSubmit={addUnit} className="flex gap-2 border-t border-line bg-ground/60 px-4 py-3">
        <input
          id={`unit-label-${p.id}`}
          className="input py-2"
          placeholder="New unit, e.g. C1"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          required
          maxLength={20}
        />
        <button className="btn btn-secondary py-2 text-sm whitespace-nowrap">Add unit</button>
      </form>
      {error && (
        <div className="px-4 pb-3">
          <Alert>{error}</Alert>
        </div>
      )}
    </section>
  );
}

// The property's verifier: the independent third party who follows up on jobs.
function VerifierLine({ property: p, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");

  async function save(verifierEmail) {
    setError("");
    try {
      await api(`/properties/${p.id}/verifier`, { method: "PUT", body: { verifierEmail } });
      setEditing(false);
      setEmail("");
      onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div className="mt-1.5 text-sm">
      {!editing && (
        <p className="text-muted">
          Verifier: {p.verifier ? <span className="text-ink">{p.verifier.name}</span> : "none yet"}{" "}
          <button className="font-medium text-brand-700" onClick={() => setEditing(true)}>
            {p.verifier ? "Change" : "Add"}
          </button>
        </p>
      )}
      {editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save(email);
          }}
          className="mt-1 space-y-2"
        >
          <input
            id={`verifier-email-${p.id}`}
            className="input py-2"
            type="email"
            placeholder="Verifier's account email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <p className="text-xs text-muted">
            A caretaker, agent or tenants' welfare officer who checks repairs independently. They sign up in the app as a verifier first.
          </p>
          <div className="flex gap-2">
            <button className="btn btn-primary flex-1 py-2 text-sm">Save</button>
            {p.verifier && (
              <button type="button" className="btn btn-danger py-2 text-sm" onClick={() => save(null)}>
                Remove
              </button>
            )}
            <button type="button" className="btn btn-secondary py-2 text-sm" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && <p className="mt-1 text-sm font-medium text-red-700">{error}</p>}
    </div>
  );
}

function Unit({ unit: u, onChanged }) {
  const [linking, setLinking] = useState(false);
  const [email, setEmail] = useState("");
  const [deposit, setDeposit] = useState("");
  const [editingDeposit, setEditingDeposit] = useState(false);
  const [error, setError] = useState("");

  async function setTenant(tenantEmail) {
    setError("");
    try {
      const body = { tenantEmail };
      if (tenantEmail && deposit !== "") body.depositAmount = Number(deposit);
      await api(`/units/${u.id}/tenant`, { method: "PUT", body });
      setLinking(false);
      setEmail("");
      setDeposit("");
      onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function saveDeposit(e) {
    e.preventDefault();
    setError("");
    try {
      await api(`/units/${u.id}/deposit`, { method: "PUT", body: { depositAmount: Number(deposit) } });
      setEditingDeposit(false);
      setDeposit("");
      onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <li className="px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">Unit {u.label}</p>
          <p className="truncate text-sm text-muted">{u.tenant ? `${u.tenant.name} · ${u.tenant.email}` : "Vacant"}</p>
          {u.tenant && !editingDeposit && (
            <p className="text-sm text-muted">
              Deposit {kes(u.depositAmount)}
              {u.depositLeft !== u.depositAmount && ` · ${kes(Math.max(u.depositLeft, 0))} left`}
              {u.depositLeft < 0 && <span className="text-red-700"> · tenant owes {kes(-u.depositLeft)}</span>}{" "}
              <button
                className="font-medium text-brand-700"
                onClick={() => {
                  setDeposit(String(u.depositAmount));
                  setEditingDeposit(true);
                }}
              >
                Edit
              </button>
            </p>
          )}
        </div>
        {u.tenant ? (
          <div className="flex shrink-0 flex-col items-end gap-1 text-sm font-medium">
            {u.moveOutStartedAt ? (
              <Link to={`/units/${u.id}/move-out`} className="rounded-full bg-orange-50 px-2.5 py-1 text-orange-800 ring-1 ring-orange-300">
                Moving out
              </Link>
            ) : (
              <Link to={`/units/${u.id}/move-out`} className="text-red-700">
                Move out
              </Link>
            )}
            <Link to={`/units/${u.id}/condition`} className="text-brand-700">
              Condition
            </Link>
          </div>
        ) : (
          !linking && (
            <button className="text-sm font-medium text-brand-700" onClick={() => setLinking(true)}>
              Add tenant
            </button>
          )
        )}
      </div>
      {editingDeposit && (
        <form onSubmit={saveDeposit} className="mt-3 flex gap-2">
          <input
            id={`deposit-${u.id}`}
            className="input py-2"
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            aria-label="Deposit in KES"
            value={deposit}
            onChange={(e) => setDeposit(e.target.value)}
            required
          />
          <button className="btn btn-primary py-2 text-sm">Save</button>
          <button type="button" className="btn btn-secondary py-2 text-sm" onClick={() => setEditingDeposit(false)}>
            Cancel
          </button>
        </form>
      )}
      {linking && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setTenant(email);
          }}
          className="mt-3 space-y-2"
        >
          <input
            id={`tenant-email-${u.id}`}
            className="input py-2"
            type="email"
            placeholder="Tenant's account email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            id={`tenant-deposit-${u.id}`}
            className="input py-2"
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            placeholder="Deposit paid, in KES (optional)"
            value={deposit}
            onChange={(e) => setDeposit(e.target.value)}
          />
          <p className="text-xs text-muted">The tenant must create their account in the app first.</p>
          <div className="flex gap-2">
            <button className="btn btn-primary flex-1 py-2 text-sm">Link tenant</button>
            <button type="button" className="btn btn-secondary py-2 text-sm" onClick={() => setLinking(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && <p className="mt-2 text-sm font-medium text-red-700">{error}</p>}
    </li>
  );
}
