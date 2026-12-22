// Labels, colours and date formatting shared by the screens.

export const CATEGORIES = [
  { value: "PLUMBING", label: "Plumbing", hint: "Leaks, taps, toilets, drains" },
  { value: "ELECTRICAL", label: "Electrical", hint: "Sockets, lights, wiring, power" },
  { value: "STRUCTURAL", label: "Structural", hint: "Walls, roof, doors, windows" },
  { value: "SECURITY", label: "Security", hint: "Locks, gates, grills" },
  { value: "APPLIANCE", label: "Appliance", hint: "Cooker, water heater, fridge" },
  { value: "PEST", label: "Pests", hint: "Rats, cockroaches, bedbugs" },
  { value: "OTHER", label: "Other", hint: "Anything else" },
];
export const categoryLabel = (v) => CATEGORIES.find((c) => c.value === v)?.label ?? v;

export const STATUS = {
  QUEUED: { label: "Waiting for connection", className: "bg-slate-100 text-slate-700 border border-dashed border-slate-400" },
  SUBMITTED: { label: "Submitted", className: "bg-sky-50 text-sky-800" },
  ASSIGNED: { label: "Assigned", className: "bg-violet-50 text-violet-800" },
  IN_PROGRESS: { label: "In progress", className: "bg-amber-50 text-amber-800" },
  QUOTED: { label: "Quote sent", className: "bg-orange-50 text-orange-800 ring-1 ring-orange-300" },
  DISPUTED: { label: "Quote disputed", className: "bg-red-50 text-red-800 ring-1 ring-red-300" },
  WORK_DONE: { label: "Work done", className: "bg-teal-50 text-teal-800 ring-1 ring-teal-300" },
  NOT_FIXED: { label: "Not fixed", className: "bg-red-50 text-red-800 ring-1 ring-red-300" },
  FIXED_BY_TENANT: { label: "Fixed by tenant", className: "bg-emerald-50 text-emerald-800" },
  DECLINED_BY_TENANT: { label: "Left as it is", className: "bg-slate-100 text-slate-600" },
  RESOLVED: { label: "Resolved", className: "bg-emerald-50 text-emerald-800" },
  CANCELLED: { label: "Cancelled", className: "bg-slate-100 text-slate-500" },
};

export const PRIORITY = {
  HIGH: { label: "High", className: "bg-red-600 text-white", dot: "bg-red-600" },
  MEDIUM: { label: "Medium", className: "bg-amber-400 text-amber-950", dot: "bg-amber-400" },
  LOW: { label: "Low", className: "bg-slate-200 text-slate-700", dot: "bg-slate-400" },
};

// Not finished: the tenant still has to confirm a WORK_DONE request.
export const OPEN_STATUSES = ["SUBMITTED", "ASSIGNED", "QUOTED", "DISPUTED", "IN_PROGRESS", "WORK_DONE", "NOT_FIXED"];
// Still being worked on: photos and priority can change.
export const ACTIVE_STATUSES = ["SUBMITTED", "ASSIGNED", "QUOTED", "DISPUTED", "IN_PROGRESS"];
// Waiting for the tenant to answer: a quote, or a fix to check.
export const TENANT_TURN = ["QUOTED", "WORK_DONE"];

// What the landlord can move a request to next (same rules as the API).
// The landlord stops at WORK_DONE; only the tenant can close a request.
export const NEXT_STATUS = {
  SUBMITTED: ["ASSIGNED", "CANCELLED"],
  ASSIGNED: ["IN_PROGRESS", "CANCELLED"],
  QUOTED: [],
  DISPUTED: [],
  IN_PROGRESS: ["WORK_DONE"],
  WORK_DONE: [],
  NOT_FIXED: [],
  RESOLVED: [],
  FIXED_BY_TENANT: [],
  DECLINED_BY_TENANT: [],
  CANCELLED: [],
};

export const ROLE_LABEL = { TENANT: "Tenant", LANDLORD: "Landlord", VERIFIER: "Verifier" };
export const FOLLOW_UP_METHOD = { CALL: "Phone call", VISIT: "Visit", IN_APP: "In-app message" };

// Money is whole Kenya shillings.
export const kes = (n) => `KES ${Number(n).toLocaleString("en-KE")}`;
export const PAYER_LABEL = { LANDLORD: "Landlord", TENANT: "Tenant", SHARED: "Shared" };
export const METHOD_LABEL = { DEPOSIT: "Taken off the deposit", NEXT_RENT: "Added to next month's rent" };
export const NEXT_STATUS_ACTION = {
  ASSIGNED: "Assign",
  IN_PROGRESS: "Start work",
  WORK_DONE: "Mark work done",
  CANCELLED: "Cancel request",
};

export function prioritySourceText(r) {
  if (r.prioritySource === "AI") {
    const pct = r.aiConfidence != null ? ` (${Math.round(r.aiConfidence * 100)}% confident)` : "";
    return `Recommended by AI${pct}`;
  }
  if (r.prioritySource === "RULE") return "Set by keyword rules (AI unavailable)";
  return "Changed by landlord";
}

const dateFmt = new Intl.DateTimeFormat("en-KE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const formatDate = (d) => (d ? dateFmt.format(new Date(d)) : "");

export function timeAgo(d) {
  const mins = Math.round((Date.now() - new Date(d)) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
