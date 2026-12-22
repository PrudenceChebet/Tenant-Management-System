import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { validate } from "../lib/errors.js";
import { pushKeys } from "../lib/push.js";
import { requireAuth } from "../middleware/auth.js";

// Lets the app turn push notifications on and off for this device.
const router = Router();
router.use(requireAuth);

// GET /api/push/key  -> the public key the browser needs to subscribe
router.get("/key", async (_req, res) => {
  const { publicKey } = await pushKeys();
  res.json({ publicKey });
});

const subscriptionSchema = z.object({
  endpoint: z.string().url().startsWith("https://", "endpoint must be https").max(500),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});

// POST /api/push/subscribe   (the browser's PushSubscription as JSON)
// The same device always belongs to whoever logged in on it last.
router.post("/subscribe", async (req, res) => {
  const { endpoint, keys } = validate(subscriptionSchema, req.body);
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    create: { endpoint, p256dh: keys.p256dh, auth: keys.auth, userId: req.user.id },
    update: { p256dh: keys.p256dh, auth: keys.auth, userId: req.user.id },
  });
  res.status(201).json({ ok: true });
});

// POST /api/push/unsubscribe   { endpoint }
router.post("/unsubscribe", async (req, res) => {
  const { endpoint } = validate(z.object({ endpoint: z.string().max(500) }), req.body);
  await prisma.pushSubscription.deleteMany({ where: { endpoint, userId: req.user.id } });
  res.json({ ok: true });
});

export default router;
