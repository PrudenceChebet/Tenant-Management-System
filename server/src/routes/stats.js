import { Router } from "express";
import { prisma } from "../db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

// Satisfaction summary for a landlord's (or verifier's) properties:
// ratings, reopened jobs, disputes, and how long fixes take by priority.
const router = Router();
router.use(requireAuth, requireRole("LANDLORD", "VERIFIER"));

const OPEN = ["SUBMITTED", "ASSIGNED", "QUOTED", "DISPUTED", "IN_PROGRESS", "WORK_DONE", "NOT_FIXED"];
const HOUR = 3600 * 1000;
const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const round1 = (n) => (n == null ? null : Math.round(n * 10) / 10);

// GET /api/stats
router.get("/", async (req, res) => {
  const scope =
    req.user.role === "LANDLORD"
      ? { unit: { property: { landlordId: req.user.id } } }
      : { unit: { property: { verifierId: req.user.id } } };
  const requests = await prisma.maintenanceRequest.findMany({
    where: scope,
    select: {
      id: true, status: true, priority: true, aiPriority: true, rating: true,
      reopenCount: true, reportedAt: true, resolvedAt: true,
    },
  });
  const ids = requests.map((r) => r.id);
  const [disputed, charges] = await Promise.all([
    prisma.statusHistory.findMany({
      where: { requestId: { in: ids }, toStatus: { in: ["DISPUTED", "NOT_FIXED"] } },
      distinct: ["requestId"],
      select: { requestId: true },
    }),
    prisma.charge.aggregate({ where: { requestId: { in: ids } }, _sum: { amount: true }, _count: true }),
  ]);

  const finished = requests.filter((r) => ["RESOLVED", "FIXED_BY_TENANT"].includes(r.status));
  const rated = requests.filter((r) => r.rating != null);
  const timeToFix = {};
  for (const p of ["HIGH", "MEDIUM", "LOW"]) {
    const hours = requests
      .filter((r) => r.status === "RESOLVED" && r.priority === p && r.resolvedAt)
      .map((r) => (r.resolvedAt - r.reportedAt) / HOUR);
    timeToFix[p] = { jobs: hours.length, averageHours: round1(avg(hours)) };
  }
  const scored = requests.filter((r) => r.aiPriority);

  res.json({
    total: requests.length,
    open: requests.filter((r) => OPEN.includes(r.status)).length,
    finished: finished.length,
    averageRating: round1(avg(rated.map((r) => r.rating))),
    ratings: rated.length,
    ratingCounts: [1, 2, 3, 4, 5].map((n) => rated.filter((r) => r.rating === n).length),
    reopened: requests.filter((r) => r.reopenCount > 0).length,
    disputed: disputed.length,
    timeToFix,
    tenantCharges: { count: charges._count, total: charges._sum.amount ?? 0 },
    // How often the landlord kept the priority the AI recommended.
    aiKept: scored.length ? Math.round((100 * scored.filter((r) => r.priority === r.aiPriority).length) / scored.length) : null,
  });
});

export default router;
