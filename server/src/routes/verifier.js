import { Router } from "express";
import { prisma } from "../db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

// The verifier's follow-up queue: every job in their properties that needs
// a third party to look at it, with the reasons why.
const router = Router();
router.use(requireAuth, requireRole("VERIFIER"));

const HOUR = 3600 * 1000;
// How long a job may wait at each priority before it counts as overdue.
const OVERDUE_HOURS = { HIGH: 24, MEDIUM: 72, LOW: 168 };
const OVERDUE_TEXT = { HIGH: "24 hours", MEDIUM: "3 days", LOW: "7 days" };
// How long the tenant has to confirm or reject finished work.
const NO_REPLY_HOURS = Number(process.env.NO_REPLY_HOURS ?? 72);
const PRIORITY_RANK = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const STILL_WAITING = new Set(["SUBMITTED", "ASSIGNED", "IN_PROGRESS"]);

// GET /api/verifier/queue
router.get("/queue", async (req, res) => {
  const requests = await prisma.maintenanceRequest.findMany({
    where: { unit: { property: { verifierId: req.user.id } } },
    include: {
      unit: { select: { label: true, property: { select: { name: true } } } },
      tenant: { select: { name: true, phone: true } },
      followUps: { select: { createdAt: true }, orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  const now = Date.now();

  const items = [];
  for (const r of requests) {
    const lastFollowUp = r.followUps[0]?.createdAt?.getTime() ?? 0;
    // A reason that started at `since` is cleared by any follow-up after it.
    const open = (since) => lastFollowUp < since;
    const reasons = [];

    if (r.status === "DISPUTED") reasons.push({ kind: "DISPUTED", text: "The tenant disputes the quote", action: true });
    if (r.status === "NOT_FIXED") reasons.push({ kind: "NOT_FIXED", text: "The tenant says it's not fixed", action: true });
    if (r.status === "WORK_DONE" && r.workDoneAt) {
      const since = r.workDoneAt.getTime() + NO_REPLY_HOURS * HOUR;
      if (now >= since) reasons.push({ kind: "NO_REPLY", text: `No reply from the tenant for ${Math.round(NO_REPLY_HOURS / 24)} days`, action: true });
    }
    if (r.status === "RESOLVED" && r.rating != null && r.rating <= 2 && open(r.resolvedAt?.getTime() ?? 0)) {
      reasons.push({ kind: "LOW_RATING", text: `Low rating: ${r.rating}/5` });
    }
    if (STILL_WAITING.has(r.status)) {
      const since = r.reportedAt.getTime() + OVERDUE_HOURS[r.priority] * HOUR;
      if (now >= since && open(since)) {
        reasons.push({ kind: "OVERDUE", text: `Overdue: ${r.priority.toLowerCase()} priority, waiting over ${OVERDUE_TEXT[r.priority]}` });
      }
    }
    if (reasons.length === 0) continue;

    const { followUps, ...request } = r;
    items.push({ request, reasons, lastFollowUpAt: followUps[0]?.createdAt ?? null });
  }

  // Decisions waiting first, then by priority, then oldest first.
  items.sort(
    (a, b) =>
      Number(!a.reasons.some((x) => x.action)) - Number(!b.reasons.some((x) => x.action)) ||
      PRIORITY_RANK[a.request.priority] - PRIORITY_RANK[b.request.priority] ||
      a.request.reportedAt - b.request.reportedAt,
  );
  res.json({ items, rules: { overdueHours: OVERDUE_HOURS, noReplyHours: NO_REPLY_HOURS } });
});

export default router;
