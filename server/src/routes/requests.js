import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { HttpError, validate } from "../lib/errors.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { decidePriority } from "../services/priority.js";

const router = Router();
router.use(requireAuth);

const CATEGORIES = ["PLUMBING", "ELECTRICAL", "STRUCTURAL", "SECURITY", "APPLIANCE", "PEST", "OTHER"];
const STATUSES = [
  "SUBMITTED", "ASSIGNED", "QUOTED", "DISPUTED", "IN_PROGRESS", "WORK_DONE",
  "RESOLVED", "FIXED_BY_TENANT", "DECLINED_BY_TENANT", "CANCELLED",
];
const PRIORITY_RANK = { HIGH: 0, MEDIUM: 1, LOW: 2 };
// Not finished yet: listed first. WORK_DONE counts, since the tenant
// still has to confirm the fix.
const OPEN = new Set(["SUBMITTED", "ASSIGNED", "QUOTED", "DISPUTED", "IN_PROGRESS", "WORK_DONE"]);
// Still being worked on: the landlord can change the priority.
const ACTIVE = new Set(["SUBMITTED", "ASSIGNED", "QUOTED", "DISPUTED", "IN_PROGRESS"]);

// Which status the landlord can move a request to next with /status.
// Anything else is rejected. Quotes have their own endpoints (/quote,
// /landlord-pays, /quote-response). The landlord can never close a
// request: after WORK_DONE only the tenant can move it on, with /confirm
// (fixed) or /reject (not fixed).
const NEXT_STATUS = {
  SUBMITTED: ["ASSIGNED", "CANCELLED"],
  ASSIGNED: ["IN_PROGRESS", "CANCELLED"],
  QUOTED: [],
  DISPUTED: [],
  IN_PROGRESS: ["WORK_DONE"],
  WORK_DONE: [],
  RESOLVED: [],
  FIXED_BY_TENANT: [],
  DECLINED_BY_TENANT: [],
  CANCELLED: [],
};

// Amounts are whole Kenya shillings.
const kes = (n) => `KES ${n.toLocaleString("en-KE")}`;
const money = (label) => z.coerce.number({ message: `${label} must be a number` }).int(`${label} must be whole shillings`);
const METHOD_TEXT = { DEPOSIT: "from the deposit", NEXT_RENT: "added to next month's rent" };
// Keeps a timeline note inside the 255 characters the column holds.
const fit = (text) => (text.length > 255 ? `${text.slice(0, 252)}...` : text);

const listInclude = {
  unit: { select: { id: true, label: true, property: { select: { id: true, name: true } } } },
  tenant: { select: { id: true, name: true, phone: true } },
  _count: { select: { photos: true } },
};

// Loads a request and checks the logged-in user is allowed to see it:
// tenants only their own, landlords only those in their properties.
async function findRequestFor(user, id) {
  const request = await prisma.maintenanceRequest.findUnique({
    where: { id },
    include: { unit: { include: { property: true } } },
  });
  if (!request) throw new HttpError(404, "Request not found");
  const allowed =
    user.role === "TENANT" ? request.tenantId === user.id : request.unit.property.landlordId === user.id;
  if (!allowed) throw new HttpError(404, "Request not found");
  return request;
}

const idParam = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(400, "Invalid request id");
  return id;
};

// ---------- Create (tenant) ----------

const createSchema = z.object({
  // Made on the phone with crypto.randomUUID(), so a request synced twice
  // from the offline queue is only saved once.
  clientId: z.string().uuid("clientId must be a UUID"),
  title: z.string().trim().min(3, "Title is too short").max(120),
  description: z.string().trim().min(10, "Describe the problem in a bit more detail").max(2000),
  category: z.enum(CATEGORIES),
  locationInUnit: z.string().trim().max(60).optional(),
  // When the tenant pressed submit. Earlier than now if it waited offline.
  reportedAt: z.coerce.date().optional(),
});

// POST /api/requests
router.post("/", requireRole("TENANT"), async (req, res) => {
  const data = validate(createSchema, req.body);

  // Already synced before? Return the saved copy instead of a duplicate.
  const existing = await prisma.maintenanceRequest.findUnique({ where: { clientId: data.clientId } });
  if (existing) {
    if (existing.tenantId !== req.user.id) throw new HttpError(409, "clientId already used");
    return res.status(200).json({ request: existing, duplicate: true });
  }

  const unit = await prisma.unit.findUnique({ where: { tenantId: req.user.id } });
  if (!unit) throw new HttpError(403, "Your account is not linked to a unit yet. Ask your landlord to add you.");

  const now = new Date();
  const reportedAt = data.reportedAt && data.reportedAt <= now ? data.reportedAt : now;
  const priority = await decidePriority(data);

  try {
    const request = await prisma.$transaction(async (tx) => {
      const created = await tx.maintenanceRequest.create({
        data: {
          clientId: data.clientId,
          title: data.title,
          description: data.description,
          category: data.category,
          locationInUnit: data.locationInUnit,
          reportedAt,
          tenantId: req.user.id,
          unitId: unit.id,
          ...priority,
        },
      });
      await tx.statusHistory.create({
        data: { requestId: created.id, toStatus: "SUBMITTED", changedById: req.user.id },
      });
      return created;
    });
    res.status(201).json({ request, duplicate: false });
  } catch (err) {
    // Two copies arrived at the same moment: the unique index caught it.
    if (err.code === "P2002") {
      const saved = await prisma.maintenanceRequest.findUnique({ where: { clientId: data.clientId } });
      return res.status(200).json({ request: saved, duplicate: true });
    }
    throw err;
  }
});

// ---------- List ----------

// GET /api/requests?status=SUBMITTED
// Open requests first, then by priority (HIGH first), then oldest first.
router.get("/", async (req, res) => {
  const status = req.query.status;
  if (status && !STATUSES.includes(status)) throw new HttpError(400, `status must be one of ${STATUSES.join(", ")}`);

  const where =
    req.user.role === "TENANT"
      ? { tenantId: req.user.id }
      : { unit: { property: { landlordId: req.user.id } } };
  if (status) where.status = status;

  const requests = await prisma.maintenanceRequest.findMany({ where, include: listInclude });

  requests.sort(
    (a, b) =>
      Number(!OPEN.has(a.status)) - Number(!OPEN.has(b.status)) ||
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      a.reportedAt - b.reportedAt,
  );

  res.json({
    requests: requests.map(({ _count, ...r }) => ({ ...r, photoCount: _count.photos })),
  });
});

// ---------- Detail ----------

// GET /api/requests/:id  (includes the status timeline for the tenant)
router.get("/:id", async (req, res) => {
  const id = idParam(req);
  await findRequestFor(req.user, id);

  const request = await prisma.maintenanceRequest.findUnique({
    where: { id },
    include: {
      ...listInclude,
      photos: { select: { id: true, url: true, createdAt: true } },
      history: {
        orderBy: { createdAt: "asc" },
        include: { changedBy: { select: { name: true, role: true } } },
      },
      overrides: {
        orderBy: { createdAt: "asc" },
        include: { changedBy: { select: { name: true } } },
      },
      charge: true,
    },
  });
  const { _count, ...rest } = request;
  res.json({ request: { ...rest, photoCount: _count.photos } });
});

// ---------- Status update ----------

const statusSchema = z.object({
  status: z.enum(STATUSES),
  note: z.string().trim().max(200).optional(),
  // Only with WORK_DONE:
  finalCost: money("Final cost").min(0).max(10_000_000).optional(), // what the job cost, for the record
  tenantCharge: money("Tenant's charge").min(0).optional(), // required when the tenant pays all or part
  chargeMethod: z.enum(["DEPOSIT", "NEXT_RENT"]).optional(),
});

// Checks the cost details sent with WORK_DONE and returns what to save,
// plus a line for the timeline.
function workDoneCost(current, { finalCost, tenantCharge, chargeMethod }) {
  const data = { finalCost: finalCost ?? null, tenantCharge: null, chargeMethod: null };
  const parts = finalCost != null ? [`Final cost ${kes(finalCost)}.`] : [];

  if (current.payer === "LANDLORD") {
    if (tenantCharge) throw new HttpError(400, "The landlord is paying for this job, so the tenant can't be charged");
    return { data, text: parts.join(" ") };
  }
  if (tenantCharge == null) throw new HttpError(400, "Enter how much the tenant pays for this job (0 if nothing)");
  if (tenantCharge > current.quoteTenantAmount) {
    throw new HttpError(400, `The tenant's charge can't be more than the ${kes(current.quoteTenantAmount)} they accepted in the quote`);
  }
  if (tenantCharge > 0 && !chargeMethod) throw new HttpError(400, "Choose whether the charge comes off the deposit or is added to next month's rent");
  data.tenantCharge = tenantCharge;
  data.chargeMethod = tenantCharge > 0 ? chargeMethod : null;
  parts.push(tenantCharge > 0 ? `Tenant pays ${kes(tenantCharge)}, ${METHOD_TEXT[chargeMethod]}.` : "Tenant pays nothing.");
  return { data, text: parts.join(" ") };
}

// PATCH /api/requests/:id/status
// Landlord moves the request along, up to WORK_DONE. A tenant may only
// cancel while it is SUBMITTED. WORK_DONE can carry the final cost and,
// for a job the tenant pays for, the tenant's charge and how it's collected.
router.patch("/:id/status", async (req, res) => {
  const id = idParam(req);
  const body = validate(statusSchema, req.body);
  const { status, note } = body;
  const current = await findRequestFor(req.user, id);

  if (req.user.role === "TENANT" && !(status === "CANCELLED" && current.status === "SUBMITTED")) {
    throw new HttpError(403, "Tenants can only cancel a request before the landlord picks it up");
  }
  if (status === "RESOLVED") {
    throw new HttpError(400, "Only the tenant can close a request, by confirming the fix. Use \"Mark work done\" instead.");
  }
  if (!NEXT_STATUS[current.status].includes(status)) {
    throw new HttpError(400, `Can't move a request from ${current.status} to ${status}`);
  }

  let data = { status };
  let fullNote = note;
  if (status === "WORK_DONE") {
    const cost = workDoneCost(current, body);
    data = { ...data, ...cost.data, workDoneAt: new Date() };
    fullNote = [note, cost.text].filter(Boolean).join(" ") || undefined;
  }

  const request = await prisma.$transaction(async (tx) => {
    const updated = await tx.maintenanceRequest.update({ where: { id }, data });
    await tx.statusHistory.create({
      data: { requestId: id, fromStatus: current.status, toStatus: status, note: fullNote && fit(fullNote), changedById: req.user.id },
    });
    return updated;
  });

  res.json({ request });
});

// ---------- Tenant confirms or rejects the fix ----------

// Loads the tenant's own request and checks the landlord has marked the
// work done, so there is something to confirm.
async function workDoneRequestFor(user, id) {
  const current = await findRequestFor(user, id);
  if (current.status !== "WORK_DONE") {
    throw new HttpError(400, "You can only confirm or reject a fix after the landlord marks the work done");
  }
  return current;
}

const confirmSchema = z.object({
  rating: z.coerce.number().int("Rating must be a whole number").min(1, "Rating must be 1 to 5").max(5, "Rating must be 1 to 5"),
  feedback: z.string().trim().max(500).optional(),
});

// POST /api/requests/:id/confirm   { rating: 1-5, feedback? }
// The tenant says the problem is fixed and rates the job. This is the only
// way a request becomes RESOLVED.
router.post("/:id/confirm", requireRole("TENANT"), async (req, res) => {
  const id = idParam(req);
  const { rating, feedback } = validate(confirmSchema, req.body);
  const current = await workDoneRequestFor(req.user, id);
  // The tenant's share, agreed in the quote, is recorded once the fix is confirmed.
  const charged = current.payer !== "LANDLORD" && current.tenantCharge > 0;

  const request = await prisma.$transaction(async (tx) => {
    const updated = await tx.maintenanceRequest.update({
      where: { id },
      data: { status: "RESOLVED", resolvedAt: new Date(), rating, feedback: feedback || null },
    });
    if (charged) {
      await tx.charge.create({
        data: {
          requestId: id,
          tenantId: current.tenantId,
          unitId: current.unitId,
          amount: current.tenantCharge,
          reason: current.chargeReason ?? "Repair",
          method: current.chargeMethod,
        },
      });
    }
    await tx.statusHistory.create({
      data: {
        requestId: id,
        fromStatus: "WORK_DONE",
        toStatus: "RESOLVED",
        note: `Tenant confirmed the fix and rated it ${rating}/5.${
          charged ? ` ${kes(current.tenantCharge)} charged, ${METHOD_TEXT[current.chargeMethod]}.` : ""
        }`,
        changedById: req.user.id,
      },
    });
    return updated;
  });

  res.json({ request });
});

const rejectSchema = z.object({
  reason: z.string().trim().min(5, "Say briefly what is still wrong").max(200),
});

// POST /api/requests/:id/reject   { reason }
// The tenant says the problem is not fixed. The request goes back to
// IN_PROGRESS for the landlord, and the reason is kept on the timeline.
router.post("/:id/reject", requireRole("TENANT"), async (req, res) => {
  const id = idParam(req);
  const { reason } = validate(rejectSchema, req.body);
  await workDoneRequestFor(req.user, id);

  const request = await prisma.$transaction(async (tx) => {
    const updated = await tx.maintenanceRequest.update({
      where: { id },
      data: { status: "IN_PROGRESS", workDoneAt: null, reopenCount: { increment: 1 } },
    });
    await tx.statusHistory.create({
      data: {
        requestId: id,
        fromStatus: "WORK_DONE",
        toStatus: "IN_PROGRESS",
        note: `Tenant says not fixed: ${reason}`,
        changedById: req.user.id,
      },
    });
    return updated;
  });

  res.json({ request });
});

// ---------- Quotes: when the tenant pays all or part ----------

const quoteSchema = z
  .object({
    payer: z.enum(["TENANT", "SHARED"], { message: "payer must be TENANT or SHARED" }),
    totalAmount: money("Total cost").min(1, "Total cost must be more than 0").max(10_000_000),
    tenantAmount: money("Tenant's share").min(1, "Tenant's share must be more than 0").optional(),
    reason: z.string().trim().min(5, "Give the reason the tenant pays, e.g. damage caused by the tenant").max(200),
  })
  .superRefine((q, ctx) => {
    if (q.payer === "SHARED" && (q.tenantAmount == null || q.tenantAmount >= q.totalAmount)) {
      ctx.addIssue({ code: "custom", path: ["tenantAmount"], message: "For a shared cost, the tenant's share must be less than the total" });
    }
  });

// POST /api/requests/:id/quote   { payer, totalAmount, tenantAmount?, reason }
// Landlord says the tenant pays all (TENANT) or part (SHARED) of this job.
// Nothing is done until the tenant answers. Also used to send a new quote
// after the tenant disputed the first one.
router.post("/:id/quote", requireRole("LANDLORD"), async (req, res) => {
  const id = idParam(req);
  const q = validate(quoteSchema, req.body);
  const current = await findRequestFor(req.user, id);
  if (!["SUBMITTED", "ASSIGNED", "DISPUTED"].includes(current.status)) {
    throw new HttpError(400, "A quote can only be sent before work starts");
  }
  const tenantAmount = q.payer === "TENANT" ? q.totalAmount : q.tenantAmount;

  const request = await prisma.$transaction(async (tx) => {
    const updated = await tx.maintenanceRequest.update({
      where: { id },
      data: {
        status: "QUOTED",
        payer: q.payer,
        quoteAmount: q.totalAmount,
        quoteTenantAmount: tenantAmount,
        chargeReason: q.reason,
        quotedAt: new Date(),
        tenantCharge: null,
        chargeMethod: null,
      },
    });
    await tx.statusHistory.create({
      data: {
        requestId: id,
        fromStatus: current.status,
        toStatus: "QUOTED",
        note: fit(`Quote: ${kes(q.totalAmount)}, tenant pays ${kes(tenantAmount)}. Reason: ${q.reason}`),
        changedById: req.user.id,
      },
    });
    return updated;
  });
  res.json({ request });
});

const landlordPaysSchema = z.object({ note: z.string().trim().max(200).optional() });

// POST /api/requests/:id/landlord-pays   { note? }
// Landlord withdraws the quote (for example after a dispute) and pays for
// the job. Work starts straight away.
router.post("/:id/landlord-pays", requireRole("LANDLORD"), async (req, res) => {
  const id = idParam(req);
  const { note } = validate(landlordPaysSchema, req.body);
  const current = await findRequestFor(req.user, id);
  if (!["QUOTED", "DISPUTED"].includes(current.status)) {
    throw new HttpError(400, "There is no quote on this request to withdraw");
  }

  const request = await prisma.$transaction(async (tx) => {
    const updated = await tx.maintenanceRequest.update({
      where: { id },
      data: {
        status: "IN_PROGRESS",
        payer: "LANDLORD",
        quoteAmount: null,
        quoteTenantAmount: null,
        chargeReason: null,
        tenantCharge: null,
        chargeMethod: null,
      },
    });
    await tx.statusHistory.create({
      data: {
        requestId: id,
        fromStatus: current.status,
        toStatus: "IN_PROGRESS",
        note: fit(["Quote withdrawn, the landlord will pay for this repair.", note].filter(Boolean).join(" ")),
        changedById: req.user.id,
      },
    });
    return updated;
  });
  res.json({ request });
});

const responseSchema = z.object({
  choice: z.enum(["ACCEPT", "FIX_MYSELF", "LEAVE", "DISPUTE"], { message: "choice must be ACCEPT, FIX_MYSELF, LEAVE or DISPUTE" }),
  note: z.string().trim().max(200).optional(),
});

// POST /api/requests/:id/quote-response   { choice, note? }
// The tenant answers a quote:
//   ACCEPT      the landlord goes ahead; the tenant pays up to the quoted share
//   FIX_MYSELF  the tenant fixes it (needs a note and a photo added after the quote)
//   LEAVE       the tenant leaves it as it is
//   DISPUTE     the tenant disagrees (needs a reason); the landlord can send a
//               new quote or pay for it
// High priority problems must be repaired properly, so for those only
// ACCEPT and DISPUTE are allowed.
router.post("/:id/quote-response", requireRole("TENANT"), async (req, res) => {
  const id = idParam(req);
  const { choice, note } = validate(responseSchema, req.body);
  const current = await findRequestFor(req.user, id);
  if (current.status !== "QUOTED") throw new HttpError(400, "There is no quote waiting for your answer on this request");

  if (["FIX_MYSELF", "LEAVE"].includes(choice) && current.priority === "HIGH") {
    throw new HttpError(400, "This is a high priority problem, so the landlord has to repair it. Accept the quote or dispute it.");
  }
  if (["FIX_MYSELF", "DISPUTE"].includes(choice) && (!note || note.length < 5)) {
    throw new HttpError(400, choice === "DISPUTE" ? "Say why you disagree with the quote" : "Say briefly what you did to fix it");
  }
  if (choice === "FIX_MYSELF") {
    const photos = await prisma.requestPhoto.count({ where: { requestId: id, createdAt: { gte: current.quotedAt } } });
    if (photos === 0) throw new HttpError(400, "Add a photo of the finished fix first, so the landlord can see it");
  }

  const outcome = {
    ACCEPT: { status: "IN_PROGRESS", text: `Tenant accepted the quote (pays up to ${kes(current.quoteTenantAmount)}).` },
    FIX_MYSELF: { status: "FIXED_BY_TENANT", text: "Tenant fixed it themselves:" },
    LEAVE: { status: "DECLINED_BY_TENANT", text: "Tenant chose to leave it as it is." },
    DISPUTE: { status: "DISPUTED", text: "Tenant disputes the quote:" },
  }[choice];
  const data = { status: outcome.status };
  if (choice === "FIX_MYSELF") data.resolvedAt = new Date();

  const request = await prisma.$transaction(async (tx) => {
    const updated = await tx.maintenanceRequest.update({ where: { id }, data });
    await tx.statusHistory.create({
      data: {
        requestId: id,
        fromStatus: "QUOTED",
        toStatus: outcome.status,
        note: fit([outcome.text, note].filter(Boolean).join(" ")),
        changedById: req.user.id,
      },
    });
    return updated;
  });
  res.json({ request });
});

// ---------- Priority override (landlord) ----------

const overrideSchema = z.object({
  priority: z.enum(["HIGH", "MEDIUM", "LOW"]),
  reason: z.string().trim().max(255).optional(),
});

// PATCH /api/requests/:id/priority
// Logged in PriorityOverride so the corrections can be used to retrain the model.
router.patch("/:id/priority", requireRole("LANDLORD"), async (req, res) => {
  const id = idParam(req);
  const { priority, reason } = validate(overrideSchema, req.body);
  const current = await findRequestFor(req.user, id);

  if (current.priority === priority) throw new HttpError(400, `Priority is already ${priority}`);
  if (!ACTIVE.has(current.status)) throw new HttpError(400, "The work on this request is already finished");

  const request = await prisma.$transaction(async (tx) => {
    await tx.priorityOverride.create({
      data: { requestId: id, fromPriority: current.priority, toPriority: priority, reason, changedById: req.user.id },
    });
    return tx.maintenanceRequest.update({
      where: { id },
      data: { priority, prioritySource: "LANDLORD" },
    });
  });

  res.json({ request });
});

export default router;
