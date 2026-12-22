import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { useAuth } from "../lib/auth.jsx";
import { api, errorText } from "../lib/api.js";
import {
  ACTIVE_STATUSES,
  FOLLOW_UP_METHOD,
  METHOD_LABEL,
  NEXT_STATUS,
  NEXT_STATUS_ACTION,
  PAYER_LABEL,
  PRIORITY,
  STATUS,
  categoryLabel,
  formatDate,
  kes,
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
  const isTenant = user.role === "TENANT";
  const isVerifier = user.role === "VERIFIER";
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
          {!isTenant && (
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

      {isTenant && r.status === "QUOTED" && <QuoteAnswer request={r} onChanged={load} />}
      {isTenant && r.status === "DISPUTED" && (
        <Alert kind="info">
          You disputed this quote. {r.unit.property.verifier ? "The verifier will look at it and decide, or your landlord" : "Your landlord"} will send a new
          quote or agree to pay for the repair.
        </Alert>
      )}
      {r.status === "NOT_FIXED" && !isVerifier && (
        <Alert kind="info">
          {isTenant ? "You said it's not fixed." : "The tenant says it's not fixed."}{" "}
          {r.unit.property.verifier
            ? `The verifier, ${r.unit.property.verifier.name}, will check and decide whether it goes back to the landlord or is closed.`
            : isTenant
              ? "Your landlord will look at it again."
              : "Start the work again below."}
        </Alert>
      )}
      {r.status === "FIXED_BY_TENANT" && (
        <Alert kind="success">{!isTenant ? "The tenant" : "You"} fixed this after the quote. See the photos and the note in Progress below.</Alert>
      )}
      {r.status === "DECLINED_BY_TENANT" && (
        <Alert kind="info">
          {!isTenant ? "The tenant" : "You"} chose to leave this as it is after the quote, so the problem is still in the unit and stays on record.
        </Alert>
      )}
      {isTenant && r.status === "WORK_DONE" && <TenantCheck request={r} onChanged={load} />}
      {!isTenant && r.status === "WORK_DONE" && (
        <Alert kind="info">
          {isLandlord ? "You" : "The landlord"} marked the work done {timeAgo(r.workDoneAt)}. The request closes once {r.tenant.name} confirms
          the fix. If they say it's not fixed, {r.unit.property.verifier ? "the verifier decides what happens next" : "it comes back to you"}.
        </Alert>
      )}
      {isVerifier && <VerifierPanel request={r} onChanged={load} />}
      {r.rating != null && <RatingCard request={r} isLandlord={!isTenant} />}
      {(r.payer !== "LANDLORD" || r.finalCost != null || r.charge) && <CostCard request={r} isLandlord={!isTenant} />}
      {r.followUps?.length > 0 && <FollowUps request={r} />}

      <Photos request={r} canEdit={isTenant && ACTIVE_STATUSES.includes(r.status)} onChanged={load} />

      <PriorityCard request={r} canOverride={isLandlord && ACTIVE_STATUSES.includes(r.status)} onChanged={load} />

      {isLandlord && <LandlordActions request={r} onChanged={load} />}
      {isTenant && r.status === "SUBMITTED" && <TenantCancel request={r} onChanged={load} />}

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

// The landlord moves the request along. Before work starts they can send
// a quote if the tenant should pay all or part; at "Mark work done" they
// record the cost and, for a quoted job, what the tenant actually pays.
function LandlordActions({ request: r, onChanged }) {
  const [note, setNote] = useState("");
  const [quoting, setQuoting] = useState(false);
  const [cost, setCost] = useState({ finalCost: "", tenantCharge: r.quoteTenantAmount ?? "", chargeMethod: "DEPOSIT" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const next = NEXT_STATUS[r.status];
  const canQuote = ["SUBMITTED", "ASSIGNED", "DISPUTED"].includes(r.status);
  const tenantPays = r.payer !== "LANDLORD";

  async function run(call) {
    setBusy(true);
    setError("");
    try {
      await call();
      setNote("");
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  function move(status) {
    const body = { status, note: note.trim() || undefined };
    if (status === "WORK_DONE") {
      if (cost.finalCost !== "") body.finalCost = Number(cost.finalCost);
      if (tenantPays) {
        body.tenantCharge = cost.tenantCharge === "" ? undefined : Number(cost.tenantCharge);
        if (body.tenantCharge > 0) body.chargeMethod = cost.chargeMethod;
      }
    }
    return run(() => api(`/requests/${r.id}/status`, { method: "PATCH", body }));
  }

  const landlordPays = () =>
    run(() => api(`/requests/${r.id}/landlord-pays`, { method: "POST", body: { note: note.trim() || undefined } }));

  if (r.status === "QUOTED") {
    return (
      <div className="card space-y-3 p-4">
        <p className="font-semibold">Waiting for the tenant</p>
        <p className="text-sm text-muted">
          You sent a quote. {r.tenant.name} can accept it, fix it themselves, leave it, or dispute it. Nothing happens until they answer.
        </p>
        {error && <Alert>{error}</Alert>}
        <button disabled={busy} onClick={landlordPays} className="btn btn-secondary w-full">
          Withdraw the quote and pay for it myself
        </button>
      </div>
    );
  }
  if (next.length === 0 && !canQuote) return null;

  const dispute = r.status === "DISPUTED" ? [...r.history].reverse().find((h) => h.toStatus === "DISPUTED") : null;

  return (
    <div className="card space-y-3 p-4">
      <p className="font-semibold">{dispute ? "The tenant disputes your quote" : "Update status"}</p>
      {dispute?.note && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-900">{dispute.note}</p>}
      {dispute && <p className="text-sm text-muted">Send a new quote, or withdraw it and pay for the repair yourself.</p>}
      {error && <Alert>{error}</Alert>}

      {next.length > 0 && (
        <>
          {next.includes("WORK_DONE") && <WorkDoneCost request={r} cost={cost} setCost={setCost} />}
          <input
            id="status-note"
            className="input"
            placeholder="Note for the tenant (optional), e.g. Plumber coming at 9am"
            maxLength={200}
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
        </>
      )}

      {dispute && (
        <button disabled={busy} onClick={landlordPays} className="btn btn-primary w-full">
          I'll pay for it, start the work
        </button>
      )}

      {canQuote &&
        (quoting ? (
          <QuoteForm request={r} onCancel={() => setQuoting(false)} onSent={onChanged} />
        ) : (
          <div className="border-t border-line pt-3">
            <button onClick={() => setQuoting(true)} className="btn btn-secondary w-full">
              {dispute ? "Send a new quote" : "Tenant should pay? Send a quote first"}
            </button>
            {!dispute && <p className="mt-1.5 text-xs text-muted">Only if the tenant caused the damage or you agreed to share the cost.</p>}
          </div>
        ))}
    </div>
  );
}

// Cost fields shown with "Mark work done".
function WorkDoneCost({ request: r, cost, setCost }) {
  const set = (key) => (e) => setCost((c) => ({ ...c, [key]: e.target.value }));
  return (
    <div className="space-y-2.5 rounded-xl bg-ground p-3">
      <label className="block text-sm">
        <span className="font-medium">What did the job cost? (KES, optional)</span>
        <input id="final-cost" className="input mt-1 py-2" type="number" min="0" step="1" inputMode="numeric" value={cost.finalCost} onChange={set("finalCost")} />
      </label>
      {r.payer !== "LANDLORD" && (
        <>
          <label className="block text-sm">
            <span className="font-medium">Tenant pays (KES)</span>
            <span className="block text-xs text-muted">At most {kes(r.quoteTenantAmount)}, the amount they accepted in the quote.</span>
            <input
              id="tenant-charge"
              className="input mt-1 py-2"
              type="number"
              min="0"
              max={r.quoteTenantAmount}
              step="1"
              inputMode="numeric"
              value={cost.tenantCharge}
              onChange={set("tenantCharge")}
            />
          </label>
          {Number(cost.tenantCharge) > 0 && (
            <fieldset className="space-y-1 text-sm">
              <legend className="mb-1 font-medium">How will they pay?</legend>
              {Object.entries(METHOD_LABEL).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2">
                  <input type="radio" name="charge-method" value={key} checked={cost.chargeMethod === key} onChange={set("chargeMethod")} />
                  {label}
                </label>
              ))}
            </fieldset>
          )}
          <p className="text-xs text-muted">The charge is recorded once the tenant confirms the fix.</p>
        </>
      )}
    </div>
  );
}

// The landlord's quote for a job the tenant pays all (TENANT) or part (SHARED) of.
function QuoteForm({ request: r, onCancel, onSent }) {
  const [q, setQ] = useState({ payer: "TENANT", totalAmount: "", tenantAmount: "", reason: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key) => (e) => setQ((v) => ({ ...v, [key]: e.target.value }));

  async function send(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = { payer: q.payer, totalAmount: Number(q.totalAmount), reason: q.reason.trim() };
      if (q.payer === "SHARED") body.tenantAmount = Number(q.tenantAmount);
      await api(`/requests/${r.id}/quote`, { method: "POST", body });
      await onSent();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={send} className="space-y-3 border-t border-line pt-3">
      <p className="font-semibold">Quote for {r.tenant.name}</p>
      {error && <Alert>{error}</Alert>}
      <fieldset className="grid grid-cols-2 gap-2 text-sm">
        <legend className="sr-only">Who pays</legend>
        {[
          ["TENANT", "Tenant pays all"],
          ["SHARED", "Share the cost"],
        ].map(([key, label]) => (
          <label key={key} className={`btn border py-2 text-sm ${q.payer === key ? "border-brand-600 bg-brand-50 text-brand-800" : "border-line bg-white"}`}>
            <input type="radio" name="payer" value={key} checked={q.payer === key} onChange={set("payer")} className="sr-only" />
            {label}
          </label>
        ))}
      </fieldset>
      <label className="block text-sm">
        <span className="font-medium">Total cost of the repair (KES)</span>
        <input id="quote-total" className="input mt-1 py-2" type="number" min="1" step="1" inputMode="numeric" required value={q.totalAmount} onChange={set("totalAmount")} />
      </label>
      {q.payer === "SHARED" && (
        <label className="block text-sm">
          <span className="font-medium">Tenant's share (KES)</span>
          <input id="quote-share" className="input mt-1 py-2" type="number" min="1" step="1" inputMode="numeric" required value={q.tenantAmount} onChange={set("tenantAmount")} />
        </label>
      )}
      <label className="block text-sm">
        <span className="font-medium">Why should the tenant pay?</span>
        <textarea
          id="quote-reason"
          className="input mt-1 min-h-20"
          placeholder="e.g. Window broken by a ball, tenant damage"
          maxLength={200}
          required
          value={q.reason}
          onChange={set("reason")}
        />
      </label>
      <div className="flex gap-2">
        <button className="btn btn-primary flex-1" disabled={busy}>
          Send quote
        </button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// The tenant answers a quote. High priority problems must be repaired
// properly, so for those only "accept" and "dispute" are offered.
function QuoteAnswer({ request: r, onChanged }) {
  const [choice, setChoice] = useState(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const high = r.priority === "HIGH";

  async function send(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/requests/${r.id}/quote-response`, { method: "POST", body: { choice, note: note.trim() || undefined } });
      await onChanged();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  const options = [
    ["ACCEPT", "Accept the quote"],
    ...(r.quoteUpheld ? [] : [["DISPUTE", "I don't agree"]]),
    ...(high ? [] : [["FIX_MYSELF", "I'll fix it myself"], ["LEAVE", "Leave it as it is"]]),
  ];
  const form = {
    ACCEPT: { text: `Your landlord will go ahead with the repair. You'll pay up to ${kes(r.quoteTenantAmount)}.`, button: "Accept and go ahead" },
    DISPUTE: { label: "Why don't you agree?", placeholder: "e.g. It was already broken when I moved in", button: "Send to landlord", required: true },
    FIX_MYSELF: {
      text: "First add a photo of the finished fix in Photos below, so your landlord can see it.",
      label: "What did you do?",
      placeholder: "e.g. Replaced the glass with a fundi",
      button: "Tell landlord it's fixed",
      required: true,
    },
    LEAVE: {
      text: "The problem stays in your unit and on the record. Nothing is charged.",
      label: "Anything to add? (optional)",
      placeholder: "",
      button: "Leave it as it is",
    },
  }[choice];

  return (
    <div className="card space-y-3 border-orange-300 p-4">
      <div>
        <p className="font-semibold">Your landlord sent a quote</p>
        <p className="text-sm text-muted">Nothing will be done until you answer.</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">Repair cost</dt>
        <dd>{kes(r.quoteAmount)}</dd>
        <dt className="text-muted">You pay</dt>
        <dd className="font-semibold">{kes(r.quoteTenantAmount)}</dd>
        <dt className="text-muted">Reason</dt>
        <dd>{r.chargeReason}</dd>
      </dl>
      {r.quoteUpheld && <p className="text-sm text-muted">The verifier has already looked at this quote, so it can't be disputed again.</p>}
      {high && <p className="text-xs text-muted">This is a high priority problem, so it has to be repaired by your landlord.</p>}
      {error && <Alert>{error}</Alert>}

      <div className="grid grid-cols-2 gap-2">
        {options.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setChoice(key);
              setError("");
            }}
            className={`btn border py-2.5 text-sm ${choice === key ? "border-brand-600 bg-brand-50 text-brand-800" : "border-line bg-white"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {form && (
        <form onSubmit={send} className="space-y-3 border-t border-line pt-3">
          {form.text && <p className="text-sm">{form.text}</p>}
          {form.label && (
            <>
              <label htmlFor="quote-note" className="block text-sm font-medium">
                {form.label}
              </label>
              <textarea
                id="quote-note"
                className="input min-h-20"
                placeholder={form.placeholder}
                maxLength={200}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </>
          )}
          <button className={`btn w-full ${choice === "LEAVE" ? "btn-secondary" : "btn-primary"}`} disabled={busy || (form.required && note.trim().length < 5)}>
            {form.button}
          </button>
        </form>
      )}
    </div>
  );
}

// The verifier's controls: settle a disagreement, or log a follow-up.
const DECISION_OPTIONS = {
  DISPUTED: [
    ["UPHOLD", "The quote stands"],
    ["REDUCE", "Lower the tenant's share"],
    ["WAIVE", "Landlord pays"],
  ],
  NOT_FIXED: [
    ["SEND_BACK", "Send back to landlord"],
    ["CLOSE", "It's fixed, close it"],
  ],
  WORK_DONE: [
    ["SEND_BACK", "Not fixed, send back"],
    ["CLOSE", "Tenant says it's fixed"],
  ],
};

function VerifierPanel({ request: r, onChanged }) {
  const options = DECISION_OPTIONS[r.status] ?? [];
  const [decision, setDecision] = useState(null); // null: just a follow-up
  const [method, setMethod] = useState("CALL");
  const [notes, setNotes] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const reason = ["DISPUTED", "NOT_FIXED"].includes(r.status) ? [...r.history].reverse().find((h) => h.toStatus === r.status)?.note : null;

  async function send(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (decision) {
        const body = { decision, method, notes: notes.trim() };
        if (decision === "REDUCE") body.amount = Number(amount);
        await api(`/requests/${r.id}/decision`, { method: "POST", body });
        setSaved("Decision saved. The tenant and landlord have been told.");
      } else {
        await api(`/requests/${r.id}/follow-ups`, { method: "POST", body: { method, notes: notes.trim() } });
        setSaved("Follow-up saved.");
      }
      setNotes("");
      setDecision(null);
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={send} className="card space-y-3 border-sky-300 p-4">
      <div>
        <p className="font-semibold">{options.length ? "Your decision" : "Log a follow-up"}</p>
        <p className="text-sm text-muted">
          {options.length
            ? "Check with the tenant and landlord, then decide. Your decision is final in the app."
            : "Record a call, visit or message about this job."}
        </p>
      </div>
      {reason && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-900">{reason}</p>}
      {r.status === "DISPUTED" && (
        <p className="text-sm">
          Quote: {kes(r.quoteAmount)}, tenant pays <strong>{kes(r.quoteTenantAmount)}</strong>. Reason: {r.chargeReason}
        </p>
      )}
      {saved && <Alert kind="success">{saved}</Alert>}
      {error && <Alert>{error}</Alert>}

      {options.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {[...options, [null, "Just log a follow-up"]].map(([key, label]) => (
            <button
              key={label}
              type="button"
              onClick={() => setDecision(key)}
              className={`btn border py-2.5 text-sm ${decision === key ? "border-brand-600 bg-brand-50 text-brand-800" : "border-line bg-white"}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {decision === "REDUCE" && (
        <label className="block text-sm">
          <span className="font-medium">New tenant share (KES), less than {kes(r.quoteTenantAmount)}</span>
          <input id="reduce-amount" className="input mt-1 py-2" type="number" min="1" step="1" inputMode="numeric" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
      )}

      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="mb-1 font-medium">How did you check?</legend>
        {Object.entries(FOLLOW_UP_METHOD).map(([key, label]) => (
          <label key={key} className="flex items-center gap-1.5">
            <input type="radio" name="follow-up-method" value={key} checked={method === key} onChange={() => setMethod(key)} />
            {label}
          </label>
        ))}
      </fieldset>
      <textarea
        id="follow-up-notes"
        className="input min-h-20"
        placeholder="What did you find? e.g. Visited, the tap still drips"
        maxLength={500}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
      {r.tenant.phone && (
        <p className="text-sm">
          Tenant:{" "}
          <a href={`tel:${r.tenant.phone}`} className="font-medium text-brand-700">
            {r.tenant.name}, {r.tenant.phone}
          </a>
        </p>
      )}
      <button className="btn btn-primary w-full" disabled={busy || notes.trim().length < 5}>
        {decision ? "Save decision" : "Save follow-up"}
      </button>
    </form>
  );
}

// The verifier's calls, visits and messages about this job.
function FollowUps({ request: r }) {
  return (
    <div className="card space-y-2 p-4">
      <p className="font-semibold">Verifier follow-ups</p>
      <ul className="space-y-2">
        {r.followUps.map((f) => (
          <li key={f.id} className="rounded-xl bg-ground p-3 text-sm">
            {f.notes}
            <span className="mt-1 block text-xs text-muted">
              {FOLLOW_UP_METHOD[f.method]} · {f.verifier.name} · {formatDate(f.createdAt)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Who pays and how much, for both sides to see.
function CostCard({ request: r, isLandlord }) {
  const you = isLandlord ? "Tenant" : "You";
  const pending = r.status === "WORK_DONE" && r.tenantCharge > 0;
  return (
    <div className="card space-y-2 p-4">
      <p className="font-semibold">Cost</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted">Who pays</dt>
        <dd>{PAYER_LABEL[r.payer]}</dd>
        {r.quoteAmount != null && (
          <>
            <dt className="text-muted">Quote</dt>
            <dd>
              {kes(r.quoteAmount)}
              {r.payer === "SHARED" && `, ${you.toLowerCase()} pay${isLandlord ? "s" : ""} ${kes(r.quoteTenantAmount)}`}
            </dd>
            <dt className="text-muted">Reason</dt>
            <dd>{r.chargeReason}</dd>
          </>
        )}
        {r.finalCost != null && (
          <>
            <dt className="text-muted">Final cost</dt>
            <dd>{kes(r.finalCost)}</dd>
          </>
        )}
        {r.tenantCharge != null && r.payer !== "LANDLORD" && (
          <>
            <dt className="text-muted">{you} pay{isLandlord ? "s" : ""}</dt>
            <dd className="font-semibold">
              {kes(r.tenantCharge)}
              {r.chargeMethod && <span className="font-normal text-muted"> · {METHOD_LABEL[r.chargeMethod].toLowerCase()}</span>}
            </dd>
          </>
        )}
      </dl>
      {r.charge && <p className="text-xs text-muted">Charged {formatDate(r.charge.createdAt)}. It shows under Charges.</p>}
      {pending && (
        <p className="text-xs text-muted">
          {isLandlord ? "Recorded as a charge once the tenant confirms the fix." : "This is recorded as a charge when you confirm the fix."}
        </p>
      )}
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
        {r.payer !== "LANDLORD" && r.tenantCharge > 0 && (
          <p className="mt-2 text-sm">
            Confirming also records your charge of <strong>{kes(r.tenantCharge)}</strong> ({METHOD_LABEL[r.chargeMethod].toLowerCase()}).
          </p>
        )}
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
