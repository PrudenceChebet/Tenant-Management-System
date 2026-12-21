import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { useAuth } from "../lib/auth.jsx";
import { api } from "../lib/api.js";
import {
  ACTIVE_STATUSES,
  NEXT_STATUS,
  NEXT_STATUS_ACTION,
  PRIORITY,
  STATUS,
  categoryLabel,
  formatDate,
  prioritySourceText,
  timeAgo,
} from "../lib/format.js";
import { Alert, PriorityChip, Spinner, StatusChip } from "../components/ui.jsx";
import { compressImage, deletePhoto, uploadPhotos } from "../lib/photos.js";

// One request: details, priority, status timeline (objective 4),
// and the landlord's controls (objective 3).
export default function RequestDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const flash = useLocation().state?.flash;
  const [request, setRequest] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setRequest((await api(`/requests/${id}`)).request);
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, [id]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  if (!request) return error ? <Alert>{error}</Alert> : <Spinner />;

  const isLandlord = user.role === "LANDLORD";
  const r = request;

  return (
    <div className="space-y-4">
      <Link to="/" className="inline-block text-sm font-medium text-brand-700">
        ← Back
      </Link>
      {flash && <Alert kind={flash.kind}>{flash.text}</Alert>}
      {error && <Alert>{error}</Alert>}

      <div className="card space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-xl font-bold leading-snug">{r.title}</h1>
          <StatusChip status={r.status} />
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted">Type</dt>
          <dd>{categoryLabel(r.category)}</dd>
          {r.locationInUnit && (
            <>
              <dt className="text-muted">Where</dt>
              <dd>{r.locationInUnit}</dd>
            </>
          )}
          <dt className="text-muted">Unit</dt>
          <dd>
            {r.unit.property.name}, {r.unit.label}
          </dd>
          {isLandlord && (
            <>
              <dt className="text-muted">Tenant</dt>
              <dd>
                {r.tenant.name}
                {r.tenant.phone && (
                  <>
                    {" · "}
                    <a href={`tel:${r.tenant.phone}`} className="font-medium text-brand-700">
                      {r.tenant.phone}
                    </a>
                  </>
                )}
              </dd>
            </>
          )}
          <dt className="text-muted">Reported</dt>
          <dd>{formatDate(r.reportedAt)}</dd>
          {r.reopenCount > 0 && (
            <>
              <dt className="text-muted">Reopened</dt>
              <dd>
                {r.reopenCount} time{r.reopenCount === 1 ? "" : "s"} (tenant said not fixed)
              </dd>
            </>
          )}
        </dl>
        <p className="rounded-xl bg-ground p-3 text-[15px] leading-relaxed whitespace-pre-wrap">{r.description}</p>
      </div>

      {!isLandlord && r.status === "WORK_DONE" && <TenantCheck request={r} onChanged={load} />}
      {isLandlord && r.status === "WORK_DONE" && (
        <Alert kind="info">
          You marked the work done {timeAgo(r.workDoneAt)}. The request closes once {r.tenant.name} confirms the fix. If they say it's
          not fixed, it comes back to you as In progress.
        </Alert>
      )}
      {r.rating != null && <RatingCard request={r} isLandlord={isLandlord} />}

      <Photos request={r} canEdit={!isLandlord && ACTIVE_STATUSES.includes(r.status)} onChanged={load} />

      <PriorityCard request={r} canOverride={isLandlord && ACTIVE_STATUSES.includes(r.status)} onChanged={load} />

      {isLandlord ? (
        <LandlordActions request={r} onChanged={load} />
      ) : (
        r.status === "SUBMITTED" && <TenantCancel request={r} onChanged={load} />
      )}

      <Timeline request={r} />
    </div>
  );
}

// Objective 3: photos attached by the tenant. Tap one to see it full size.
const MAX_PER_REQUEST = 5;
function Photos({ request: r, canEdit, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (r.photos.length === 0 && !canEdit) return null;

  async function add(e) {
    const files = [...e.target.files].slice(0, Math.min(3, MAX_PER_REQUEST - r.photos.length));
    e.target.value = "";
    if (!files.length) return;
    setBusy(true);
    setError("");
    try {
      await uploadPhotos(r.id, await Promise.all(files.map(compressImage)));
      await onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(photoId) {
    setError("");
    try {
      await deletePhoto(r.id, photoId);
      await onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="card p-4">
      <p className="mb-3 font-semibold">Photos</p>
      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        {r.photos.map((p, i) => (
          <div key={p.id} className="relative aspect-square overflow-hidden rounded-xl bg-ground">
            <a href={p.url} target="_blank" rel="noreferrer">
              <img src={p.url} alt={`Photo ${i + 1} of the problem`} loading="lazy" className="size-full object-cover" />
            </a>
            {canEdit && (
              <button
                onClick={() => remove(p.id)}
                className="absolute top-1 right-1 grid size-7 place-items-center rounded-full bg-black/60 text-white"
                aria-label={`Delete photo ${i + 1}`}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            )}
          </div>
        ))}
        {canEdit && r.photos.length < MAX_PER_REQUEST && (
          <label className="grid aspect-square cursor-pointer place-items-center rounded-xl border-2 border-dashed border-line text-xs font-medium text-muted hover:border-brand-600 hover:text-brand-700">
            {busy ? "Uploading…" : "Add photo"}
            <input id="add-photo" type="file" accept="image/*" multiple className="hidden" onChange={add} disabled={busy} />
          </label>
        )}
      </div>
    </div>
  );
}

function PriorityCard({ request: r, canOverride, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [priority, setPriority] = useState(r.priority);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/requests/${r.id}/priority`, { method: "PATCH", body: { priority, reason: reason || undefined } });
      setEditing(false);
      setReason("");
      await onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm text-muted">Priority</p>
          <div className="mt-1 flex items-center gap-2">
            <PriorityChip priority={r.priority} />
            <span className="text-sm text-muted">{prioritySourceText(r)}</span>
          </div>
          {r.prioritySource === "LANDLORD" && r.aiPriority && (
            <p className="mt-1 text-xs text-muted">The AI had suggested {PRIORITY[r.aiPriority].label.toLowerCase()}.</p>
          )}
        </div>
        {canOverride && !editing && (
          <button className="btn btn-secondary py-2 text-sm" onClick={() => setEditing(true)}>
            Change
          </button>
        )}
      </div>

      {editing && (
        <form onSubmit={save} className="mt-4 space-y-3 border-t border-line pt-4">
          {error && <Alert>{error}</Alert>}
          <div className="grid grid-cols-3 gap-2">
            {Object.entries(PRIORITY).map(([value, p]) => (
              <label
                key={value}
                className={`btn cursor-pointer border py-2 text-sm ${priority === value ? "border-brand-600 bg-brand-50" : "border-line bg-white"}`}
              >
                <input type="radio" name="priority" value={value} checked={priority === value} onChange={() => setPriority(value)} className="sr-only" />
                <span className={`size-2.5 rounded-full ${p.dot}`} />
                {p.label}
              </label>
            ))}
          </div>
          <input
            id="override-reason"
            className="input"
            placeholder="Reason (optional, helps improve the AI)"
            maxLength={255}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex gap-2">
            <button className="btn btn-primary flex-1" disabled={busy || priority === r.priority}>
              Save priority
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function LandlordActions({ request: r, onChanged }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const next = NEXT_STATUS[r.status];
  if (next.length === 0) return null;

  async function move(status) {
    setBusy(true);
    setError("");
    try {
      await api(`/requests/${r.id}/status`, { method: "PATCH", body: { status, note: note.trim() || undefined } });
      setNote("");
      await onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-3 p-4">
      <p className="font-semibold">Update status</p>
      {error && <Alert>{error}</Alert>}
      <input
        id="status-note"
        className="input"
        placeholder="Note for the tenant (optional), e.g. Plumber coming at 9am"
        maxLength={255}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        {next.map((s) => (
          <button key={s} disabled={busy} onClick={() => move(s)} className={`btn flex-1 ${s === "CANCELLED" ? "btn-danger" : "btn-primary"}`}>
            {NEXT_STATUS_ACTION[s]}
          </button>
        ))}
      </div>
    </div>
  );
}

// The tenant checks the landlord's work: confirm and rate it (this is the
// only way a request closes), or say it's not fixed and why.
function TenantCheck({ request: r, onChanged }) {
  const [answer, setAnswer] = useState(null); // "fixed" | "not-fixed"
  const [rating, setRating] = useState(0);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (answer === "fixed") {
        await api(`/requests/${r.id}/confirm`, { method: "POST", body: { rating, feedback: text.trim() || undefined } });
      } else {
        await api(`/requests/${r.id}/reject`, { method: "POST", body: { reason: text.trim() } });
      }
      await onChanged();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-3 border-teal-300 p-4">
      <div>
        <p className="font-semibold">Is it fixed?</p>
        <p className="text-sm text-muted">Your landlord marked this work done {timeAgo(r.workDoneAt)}. Please check it and let them know.</p>
      </div>
      {error && <Alert>{error}</Alert>}

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setAnswer("fixed")}
          className={`btn border py-2.5 text-sm ${answer === "fixed" ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-line bg-white"}`}
        >
          Yes, it's fixed
        </button>
        <button
          type="button"
          onClick={() => setAnswer("not-fixed")}
          className={`btn border py-2.5 text-sm ${answer === "not-fixed" ? "border-red-600 bg-red-50 text-red-800" : "border-line bg-white"}`}
        >
          No, not fixed
        </button>
      </div>

      {answer === "fixed" && (
        <form onSubmit={send} className="space-y-3 border-t border-line pt-3">
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">How happy are you with the job?</legend>
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className="cursor-pointer">
                  <input type="radio" name="rating" value={n} checked={rating === n} onChange={() => setRating(n)} className="sr-only" />
                  <span className={`text-3xl leading-none ${n <= rating ? "text-amber-500" : "text-slate-300"}`} aria-label={`${n} out of 5`}>
                    ★
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <textarea
            id="confirm-feedback"
            className="input min-h-20"
            placeholder="Anything to add? (optional)"
            maxLength={500}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button className="btn btn-primary w-full" disabled={busy || rating === 0}>
            {rating === 0 ? "Pick a rating first" : "Confirm and close request"}
          </button>
        </form>
      )}

      {answer === "not-fixed" && (
        <form onSubmit={send} className="space-y-3 border-t border-line pt-3">
          <label htmlFor="reject-reason" className="block text-sm font-medium">
            What's still wrong?
          </label>
          <textarea
            id="reject-reason"
            className="input min-h-20"
            placeholder="e.g. The tap still drips at night"
            maxLength={200}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button className="btn btn-danger w-full" disabled={busy || text.trim().length < 5}>
            Send back to landlord
          </button>
        </form>
      )}
    </div>
  );
}

function RatingCard({ request: r, isLandlord }) {
  return (
    <div className="card p-4">
      <p className="text-sm text-muted">{isLandlord ? "Tenant's rating" : "Your rating"}</p>
      <p className="mt-1 text-lg font-semibold">
        <span className="text-amber-500">{"★".repeat(r.rating)}</span>
        <span className="text-slate-300">{"★".repeat(5 - r.rating)}</span> <span className="text-sm text-muted">{r.rating}/5</span>
      </p>
      {r.feedback && <p className="mt-2 rounded-xl bg-ground p-3 text-sm">{r.feedback}</p>}
      {r.resolvedAt && <p className="mt-2 text-xs text-muted">Confirmed {formatDate(r.resolvedAt)}</p>}
    </div>
  );
}

function TenantCancel({ request: r, onChanged }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");

  async function cancel() {
    try {
      await api(`/requests/${r.id}/status`, { method: "PATCH", body: { status: "CANCELLED" } });
      await onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-2">
      {error && <Alert>{error}</Alert>}
      {confirming ? (
        <div className="card flex flex-wrap items-center gap-2 p-3">
          <p className="flex-1 text-sm">Cancel this request?</p>
          <button className="btn btn-danger py-2 text-sm" onClick={cancel}>
            Yes, cancel it
          </button>
          <button className="btn btn-secondary py-2 text-sm" onClick={() => setConfirming(false)}>
            Keep it
          </button>
        </div>
      ) : (
        <button className="btn btn-secondary w-full text-sm" onClick={() => setConfirming(true)}>
          Cancel this request
        </button>
      )}
    </div>
  );
}

// Status history plus priority changes, oldest first.
function Timeline({ request: r }) {
  const events = [
    ...r.history.map((h) => ({
      at: h.createdAt,
      title: STATUS[h.toStatus]?.label ?? h.toStatus,
      by: h.changedBy.name,
      note: h.note,
      status: h.toStatus,
    })),
    ...r.overrides.map((o) => ({
      at: o.createdAt,
      title: `Priority changed from ${PRIORITY[o.fromPriority].label} to ${PRIORITY[o.toPriority].label}`,
      by: o.changedBy.name,
      note: o.reason,
    })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));

  return (
    <div className="card p-4">
      <p className="mb-3 font-semibold">Progress</p>
      <ol className="relative space-y-4 border-l-2 border-line pl-5">
        {events.map((e, i) => (
          <li key={i} className="relative">
            <span
              className={`absolute top-1 -left-[27px] size-3 rounded-full border-2 border-white ${i === events.length - 1 ? "bg-brand-600" : "bg-slate-300"}`}
            />
            <p className="text-sm font-semibold">{e.title}</p>
            <p className="text-xs text-muted">
              {formatDate(e.at)} · {e.by}
            </p>
            {e.note && <p className="mt-1 text-sm">{e.note}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}
