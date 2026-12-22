import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { HttpError, validate } from "../lib/errors.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

// Landlord tools: properties, units, and linking a tenant to a unit.
const router = Router();
const landlordOnly = [requireAuth, requireRole("LANDLORD")];

const unitInclude = { tenant: { select: { id: true, name: true, email: true, phone: true } } };

async function ownProperty(landlordId, id) {
  if (!Number.isInteger(id)) throw new HttpError(404, "Property not found");
  const property = await prisma.property.findUnique({ where: { id } });
  if (!property || property.landlordId !== landlordId) throw new HttpError(404, "Property not found");
  return property;
}

// PUT /api/properties/:id/verifier   { verifierEmail }  (null to remove)
// Links the independent verifier who follows up on this property's jobs.
// They must have created a verifier account in the app first.
router.put("/properties/:id/verifier", landlordOnly, async (req, res) => {
  const propertyId = Number(req.params.id);
  if (!Number.isInteger(propertyId)) throw new HttpError(404, "Property not found");
  await ownProperty(req.user.id, propertyId);
  const { verifierEmail } = validate(
    z.object({ verifierEmail: z.string().trim().toLowerCase().email("Enter a valid email").nullable() }),
    req.body,
  );
  let verifierId = null;
  if (verifierEmail) {
    const verifier = await prisma.user.findUnique({ where: { email: verifierEmail } });
    if (!verifier || verifier.role !== "VERIFIER") {
      throw new HttpError(404, "No verifier account with that email. Ask them to sign up in the app as a verifier first.");
    }
    verifierId = verifier.id;
  }
  const property = await prisma.property.update({
    where: { id: propertyId },
    data: { verifierId },
    include: { verifier: { select: { id: true, name: true, email: true, phone: true } } },
  });
  res.json({ property });
});

// GET /api/properties
// Each unit also carries depositLeft: its deposit minus the repair charges
// taken off it for the current tenant.
router.get("/properties", landlordOnly, async (req, res) => {
  const properties = await prisma.property.findMany({
    where: { landlordId: req.user.id },
    orderBy: { name: "asc" },
    include: {
      units: { orderBy: { label: "asc" }, include: unitInclude },
      verifier: { select: { id: true, name: true, email: true, phone: true } },
    },
  });
  const unitIds = properties.flatMap((p) => p.units.map((u) => u.id));
  const deductions = await prisma.charge.findMany({
    where: { unitId: { in: unitIds }, method: "DEPOSIT" },
    select: { unitId: true, tenantId: true, amount: true },
  });
  for (const p of properties) {
    for (const u of p.units) {
      const used = deductions
        .filter((d) => d.unitId === u.id && d.tenantId === u.tenantId)
        .reduce((total, d) => total + d.amount, 0);
      u.depositLeft = u.depositAmount - used;
    }
  }
  res.json({ properties });
});

const propertySchema = z.object({
  name: z.string().trim().min(2).max(100),
  location: z.string().trim().min(2).max(150),
});

// POST /api/properties
router.post("/properties", landlordOnly, async (req, res) => {
  const data = validate(propertySchema, req.body);
  const property = await prisma.property.create({ data: { ...data, landlordId: req.user.id } });
  res.status(201).json({ property });
});

const unitSchema = z.object({ label: z.string().trim().min(1).max(20) });

// POST /api/properties/:id/units
router.post("/properties/:id/units", landlordOnly, async (req, res) => {
  const property = await ownProperty(req.user.id, Number(req.params.id));
  const { label } = validate(unitSchema, req.body);
  const clash = await prisma.unit.findUnique({ where: { propertyId_label: { propertyId: property.id, label } } });
  if (clash) throw new HttpError(409, `Unit ${label} already exists in ${property.name}`);
  const unit = await prisma.unit.create({ data: { label, propertyId: property.id } });
  res.status(201).json({ unit });
});

const depositField = z.coerce.number({ message: "Deposit must be a number" }).int("Deposit must be whole shillings").min(0).max(10_000_000);

const assignSchema = z.object({
  // Email of a registered tenant, or null to mark the unit vacant.
  tenantEmail: z.string().trim().toLowerCase().email().nullable(),
  // Deposit the new tenant paid, in KES. Optional; set to 0 when vacated.
  depositAmount: depositField.optional(),
});

// PUT /api/units/:id/tenant
router.put("/units/:id/tenant", landlordOnly, async (req, res) => {
  const unitId = Number(req.params.id);
  if (!Number.isInteger(unitId)) throw new HttpError(404, "Unit not found");
  const unit = await prisma.unit.findUnique({ where: { id: unitId } });
  if (!unit) throw new HttpError(404, "Unit not found");
  await ownProperty(req.user.id, unit.propertyId);
  const { tenantEmail, depositAmount } = validate(assignSchema, req.body);

  let tenantId = null;
  if (tenantEmail) {
    const tenant = await prisma.user.findUnique({ where: { email: tenantEmail }, include: { unit: true } });
    if (!tenant || tenant.role !== "TENANT") throw new HttpError(404, "No tenant account with that email");
    if (tenant.unit && tenant.unit.id !== unit.id) {
      throw new HttpError(409, `${tenant.name} is already linked to another unit`);
    }
    tenantId = tenant.id;
  }

  // A new tenant (or none) starts with their own deposit; the same tenant keeps theirs.
  const sameTenant = tenantId !== null && tenantId === unit.tenantId;
  const deposit = tenantId === null ? 0 : (depositAmount ?? (sameTenant ? unit.depositAmount : 0));
  if (unit.moveOutStartedAt) throw new HttpError(400, "This tenant is moving out. Finish or cancel the move-out first.");
  const updated = await prisma.$transaction(async (tx) => {
    // A tenant who moved out before can rent again: open their account.
    if (tenantId) await tx.user.update({ where: { id: tenantId }, data: { active: true } });
    return tx.unit.update({
      where: { id: unit.id },
      data: { tenantId, depositAmount: deposit },
      include: unitInclude,
    });
  });
  res.json({ unit: updated });
});

// PUT /api/units/:id/deposit   { depositAmount }
// Records the deposit the unit's current tenant paid.
router.put("/units/:id/deposit", landlordOnly, async (req, res) => {
  const unitId = Number(req.params.id);
  if (!Number.isInteger(unitId)) throw new HttpError(404, "Unit not found");
  const unit = await prisma.unit.findUnique({ where: { id: unitId } });
  if (!unit) throw new HttpError(404, "Unit not found");
  await ownProperty(req.user.id, unit.propertyId);
  if (!unit.tenantId) throw new HttpError(400, "This unit is vacant. Link a tenant first.");
  const { depositAmount } = validate(z.object({ depositAmount: depositField }), req.body);
  const updated = await prisma.unit.update({ where: { id: unit.id }, data: { depositAmount }, include: unitInclude });
  res.json({ unit: updated });
});

export default router;
