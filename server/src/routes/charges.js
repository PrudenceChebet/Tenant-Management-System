import { Router } from "express";
import { prisma } from "../db.js";
import { requireAuth } from "../middleware/auth.js";

// Repair charges and the deposit. Only a record: paying or deducting the
// money happens outside the app.
const router = Router();
router.use(requireAuth);

const sum = (charges, method) => charges.filter((c) => c.method === method).reduce((total, c) => total + c.amount, 0);

const chargeInclude = {
  request: { select: { id: true, title: true } },
  unit: { select: { id: true, label: true, property: { select: { name: true } } } },
  tenant: { select: { id: true, name: true } },
};

// GET /api/charges
// Tenant: their deposit, every charge against it, and what's left.
// Landlord: every charge in their properties, newest first.
router.get("/", async (req, res) => {
  if (req.user.role === "TENANT") {
    const unit = await prisma.unit.findUnique({ where: { tenantId: req.user.id } });
    const charges = await prisma.charge.findMany({
      where: { tenantId: req.user.id },
      orderBy: { createdAt: "desc" },
      include: chargeInclude,
    });
    // Only charges for the unit they rent now count against its deposit.
    const current = unit ? charges.filter((c) => c.unitId === unit.id) : [];
    const deposit = unit?.depositAmount ?? 0;
    const fromDeposit = sum(current, "DEPOSIT");
    return res.json({
      deposit,
      fromDeposit,
      depositLeft: deposit - fromDeposit,
      addedToRent: sum(current, "NEXT_RENT"),
      charges,
    });
  }

  const charges = await prisma.charge.findMany({
    where: { unit: { property: { landlordId: req.user.id } } },
    orderBy: { createdAt: "desc" },
    include: chargeInclude,
  });
  res.json({ charges });
});

export default router;
