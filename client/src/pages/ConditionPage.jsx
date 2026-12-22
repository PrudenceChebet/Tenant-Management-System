import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, errorText } from "../lib/api.js";
import { formatDate } from "../lib/format.js";
import { Alert, EmptyState, Spinner } from "../components/ui.jsx";

// A unit's condition record: problems left unrepaired, fixes the tenant did
// themselves, and notes from the landlord or verifier. Checked at move-out.
export default function ConditionPage() {
  const { id } = useParams();
  const [notes, setNotes] = useState(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setNotes((await api(`/units/${id}/condition`)).notes);
    } catch (err) {
      setError(err.message);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  async function add(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/units/${id}/condition`, { method: "POST", body: { note: text.trim() } });
      setText("");
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (!notes) return error ? <Alert>{error}</Alert> : <Spinner />;

  return (
    <div className="space-y-4">
      <Link to={-1} className="inline-block text-sm font-medium text-brand-700">
        ← Back
      </Link>
      <h1 className="text-2xl font-bold">Condition record</h1>
      {error && <Alert>{error}</Alert>}
      <form onSubmit={add} className="card space-y-2 p-4">
        <label htmlFor="condition-note" className="block text-sm font-medium">
          Add a note
        </label>
        <textarea
          id="condition-note"
          className="input min-h-20"
          placeholder="e.g. New tiles in the bathroom, small crack in the kitchen wall"
          maxLength={500}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn btn-primary w-full" disabled={busy || text.trim().length < 5}>
          Save note
        </button>
      </form>
      {notes.length === 0 ? (
        <EmptyState title="Nothing noted yet">Notes appear here, and problems a tenant chose to leave are added by themselves.</EmptyState>
      ) : (
        <ul className="space-y-2">
          {notes.map((n) => (
            <li key={n.id} className="card px-4 py-3 text-sm">
              {n.note}
              <span className="mt-1 block text-xs text-muted">{formatDate(n.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
