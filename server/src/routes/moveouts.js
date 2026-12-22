import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { HttpError, validate } from "../lib/errors.js";
import { notify } from "../lib/push.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

// The unit condition record and the move-out process:
//   1. the landlord starts the move-out,
//   2. open disputes and unanswered quotes or fixes must be settled first,
//   3. the unit is inspected against its condition record, and any damage
//      found is charged against the deposit,
//   4. the final statement shows the refund due or the balance owed,
//   5. the tenant's account is closed (not deleted) and the unit is vacant.
// Mounted at /api, so authentication is added on each route rather than
// with router.use (which would also catch other routers' paths).
const router = Router();

const kes = (n) => `KES ${n.toLocaleString("en-KE")}`;
// A tenant has to answer these, or the verifier has to settle them, before move-out.
const BLOCKING = ["QUOTED", "DISPUTED", "WORK_DONE", "NOT_FIXED"];
const STILL_OPEN = ["SUBMITTED", "ASSIGNED", "IN_PROGRESS"];

const unitIdParam = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(404, "Unit not found");
  return id;
};

// Loads a unit the user may see. `write` means only its landlord.
async function unitFor(user, unitId, { write = false } = {}) {
  const unit = await prisma.unit.findUnique({
    where: { id: unitId },
    include: { property: true, tenant: { select: { id: true, name: true, email: true, phone: true } } },
  });
  if (!unit) throw new HttpError(404, "Unit not found");
  const isLandlord = unit.property.landlordId === user.id;
  const allowed = write
    ? isLandlord
    : isLandlord || unit.property.verifierId === user.id || (user.role === "TENANT" && unit.tenantId === user.id);
  if (!allowed) throw new HttpError(404, "Unit not found");
  return unit;
}

// ---------- Condition record ----------

// GET /api/units/:id/condition
router.get("/units/:id/condition", requireAuth, async (req, res) => {
  const unit = await unitFor(req.user, unitIdParam(req));
  const notes = await prisma.conditionNote.findMany({ where: { unitId: unit.id }, orderBy: { createdAt: "desc" } });
  res.json({ notes });
});

const noteSchema = z.object({ note: z.string().trim().min(5, "Write a short note").max(500) });

// POST /api/units/:id/condition   { note }   (landlord or verifier)
router.post("/units/:id/condition", requireAuth, requireRole("LANDLORD", "VERIFIER"), async (req, res) => {
  const unit = await unitFor(req.user, unitIdParam(req));
  const { note } = validate(noteSchema, req.body);
  const created = await prisma.conditionNote.create({
    data: { unitId: unit.id, tenantId: unit.tenantId, note, createdById: req.user.id },
  });
  res.status(201).json({ note: created });
});

// ---------- Move-out ----------

// The current move-out with its running statement.
async function summary(unit, moveOut) {
  const [charges, blockers, stillOpen, notes] = await Promise.all([
    prisma.charge.findMany({
      where: { unitId: unit.id, tenantId: moveOut.tenantId },
      include: { request: { select: { id: true, title: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.maintenanceRequest.findMany({
      where: { unitId: unit.id, tenantId: moveOut.tenantId, status: { in: BLOCKING } },
      select: { id: true, title: true, status: true },
    }),
    prisma.maintenanceRequest.findMany({
      where: { unitId: unit.id, tenantId: moveOut.tenantId, status: { in: STILL_OPEN } },
      select: { id: true, title: true, status: true },
    }),
    prisma.conditionNote.findMany({ where: { unitId: unit.id }, orderBy: { createdAt: "desc" } }),
  ]);
  const sum = (list) => list.reduce((total, c) => total + c.amount, 0);
  const deposit = moveOut.completedAt ? moveOut.deposit : unit.depositAmount;
  const fromDeposit = sum(charges.filter((c) => c.method === "DEPOSIT"));
  const inspectionCharges = sum(moveOut.charges);
  return {
    moveOut,
    tenant: unit.tenant,
    deposit,
    repairCharges: charges,
    fromDeposit,
    addedToRent: sum(charges.filter((c) => c.method === "NEXT_RENT")),
    inspectionCharges,
    balance: deposit - fromDeposit - inspectionCharges,
    blockers,
    stillOpen,
    conditionNotes: notes,
  };
}

async function openMoveOut(unitId) {
  return prisma.moveOut.findFirst({
    where: { unitId, completedAt: null },
    include: { charges: { orderBy: { createdAt: "asc" } } },
    orderBy: { startedAt: "desc" },
  });
}

// POST /api/units/:id/move-out   (landlord starts it)
router.post("/units/:id/move-out", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const unit = await unitFor(req.user, unitIdParam(req), { write: true });
  if (!unit.tenantId) throw new HttpError(400, "This unit is vacant");
  if (await openMoveOut(unit.id)) throw new HttpError(400, "A move-out is already in progress for this unit");

  const moveOut = await prisma.$transaction(async (tx) => {
    await tx.unit.update({ where: { id: unit.id }, data: { moveOutStartedAt: new Date() } });
    return tx.moveOut.create({ data: { unitId: unit.id, tenantId: unit.tenantId }, include: { charges: true } });
  });
  notify([unit.tenantId], {
    title: "Moving out",
    body: "Your landlord has started your move-out. Please answer any open quotes or fixes in the app.",
    url: "/",
  });
  res.status(201).json(await summary(unit, moveOut));
});

// GET /api/units/:id/move-out   (landlord or verifier: the running statement)
router.get("/units/:id/move-out", requireAuth, requireRole("LANDLORD", "VERIFIER"), async (req, res) => {
  const unit = await unitFor(req.user, unitIdParam(req));
  const moveOut = await openMoveOut(unit.id);
  if (!moveOut) throw new HttpError(404, "No move-out in progress for this unit");
  res.json(await summary(unit, moveOut));
});

const chargeSchema = z.object({
  amount: z.coerce.number({ message: "Amount must be a number" }).int("Amount must be whole shillings").min(1).max(10_000_000),
  reason: z.string().trim().min(5, "Say what the damage is").max(200),
});

// POST /api/units/:id/move-out/charges   { amount, reason }
// Damage found at the inspection, taken off the deposit.
router.post("/units/:id/move-out/charges", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const unit = await unitFor(req.user, unitIdParam(req), { write: true });
  const moveOut = await openMoveOut(unit.id);
  if (!moveOut) throw new HttpError(404, "No move-out in progress for this unit");
  const { amount, reason } = validate(chargeSchema, req.body);
  await prisma.moveOutCharge.create({ data: { moveOutId: moveOut.id, amount, reason } });
  res.status(201).json(await summary(unit, await openMoveOut(unit.id)));
});

// DELETE /api/units/:id/move-out/charges/:chargeId   (to fix a mistake)
router.delete("/units/:id/move-out/charges/:chargeId", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const unit = await unitFor(req.user, unitIdParam(req), { write: true });
  const moveOut = await openMoveOut(unit.id);
  if (!moveOut) throw new HttpError(404, "No move-out in progress for this unit");
  await prisma.moveOutCharge.deleteMany({ where: { id: Number(req.params.chargeId), moveOutId: moveOut.id } });
  res.json(await summary(unit, await openMoveOut(unit.id)));
});

// POST /api/units/:id/move-out/cancel   (the tenant is staying after all)
router.post("/units/:id/move-out/cancel", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const unit = await unitFor(req.user, unitIdParam(req), { write: true });
  const moveOut = await openMoveOut(unit.id);
  if (!moveOut) throw new HttpError(404, "No move-out in progress for this unit");
  await prisma.$transaction([
    prisma.moveOut.delete({ where: { id: moveOut.id } }),
    prisma.unit.update({ where: { id: unit.id }, data: { moveOutStartedAt: null } }),
  ]);
  res.json({ ok: true });
});

// POST /api/units/:id/move-out/complete   { inspectionNotes }
// Saves the final statement, closes the tenant's account and frees the unit.
router.post("/units/:id/move-out/complete", requireAuth, requireRole("LANDLORD"), async (req, res) => {
  const unit = await unitFor(req.user, unitIdParam(req), { write: true });
  const moveOut = await openMoveOut(unit.id);
  if (!moveOut) throw new HttpError(404, "No move-out in progress for this unit");
  const { inspectionNotes } = validate(
    z.object({ inspectionNotes: z.string().trim().min(5, "Write a short note of what the inspection found").max(1000) }),
    req.body,
  );
  const s = await summary(unit, moveOut);
  if (s.blockers.length > 0) {
    throw new HttpError(
      400,
      `Settle these first: ${s.blockers.map((b) => `"${b.title}" (${b.status.toLowerCase().replaceAll("_", " ")})`).join(", ")}`,
    );
  }

  const tenantId = moveOut.tenantId;
  const result = s.balance >= 0 ? `refund due ${kes(s.balance)}` : `tenant owes ${kes(-s.balance)}`;
  await prisma.$transaction(async (tx) => {
    await tx.moveOut.update({
      where: { id: moveOut.id },
      data: {
        completedAt: new Date(),
        inspectionNotes,
        deposit: s.deposit,
        fromDeposit: s.fromDeposit,
        inspectionCharges: s.inspectionCharges,
        addedToRent: s.addedToRent,
        balance: s.balance,
      },
    });
    await tx.conditionNote.create({
      data: {
        unitId: unit.id,
        tenantId,
        note: `${unit.tenant.name} moved out. Inspection: ${inspectionNotes}`.slice(0, 500),
        createdById: req.user.id,
      },
    });
    await tx.unit.update({ where: { id: unit.id }, data: { tenantId: null, depositAmount: 0, moveOutStartedAt: null } });
    await tx.user.update({ where: { id: tenantId }, data: { active: false } });
  });
  notify([tenantId], { title: "Move-out complete", body: `Your final statement: ${result}.`, url: "/" });

  const done = await prisma.moveOut.findUnique({ where: { id: moveOut.id }, include: { charges: true } });
  res.json({ ...s, moveOut: done, balance: done.balance });
});

// ---------- Statements ----------

const statementInclude = {
  charges: { orderBy: { createdAt: "asc" } },
  tenant: { select: { id: true, name: true, email: true, phone: true } },
  unit: { select: { id: true, label: true, property: { select: { id: true, name: true, landlordId: true, verifierId: true } } } },
};

// GET /api/move-outs   (landlord or verifier: finished move-outs, newest first)
router.get("/move-outs", requireAuth, requireRole("LANDLORD", "VERIFIER"), async (req, res) => {
  const where =
    req.user.role === "LANDLORD"
      ? { completedAt: { not: null }, unit: { property: { landlordId: req.user.id } } }
      : { completedAt: { not: null }, unit: { property: { verifierId: req.user.id } } };
  const moveOuts = await prisma.moveOut.findMany({ where, include: statementInclude, orderBy: { completedAt: "desc" } });
  res.json({ moveOuts });
});

// GET /api/move-outs/:id   (one final statement, with the repair charges in it)
router.get("/move-outs/:id", requireAuth, requireRole("LANDLORD", "VERIFIER"), async (req, res) => {
  const moveOut = await prisma.moveOut.findUnique({ where: { id: Number(req.params.id) || 0 }, include: statementInclude });
  const p = moveOut?.unit.property;
  if (!moveOut || !moveOut.completedAt || (p.landlordId !== req.user.id && p.verifierId !== req.user.id)) {
    throw new HttpError(404, "Statement not found");
  }
  const repairCharges = await prisma.charge.findMany({
    where: { unitId: moveOut.unitId, tenantId: moveOut.tenantId, createdAt: { lte: moveOut.completedAt } },
    include: { request: { select: { id: true, title: true } } },
    orderBy: { createdAt: "asc" },
  });
  res.json({ moveOut, repairCharges });
});

export default router;
