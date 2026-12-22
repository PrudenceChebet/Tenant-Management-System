import * as webpush from "web-push";
import { prisma } from "../db.js";

// Web Push: notifications on phones and computers that turned them on in
// the app, even when the app is closed. Uses VAPID keys, which identify
// this server to the browsers' push services. If VAPID_PUBLIC_KEY and
// VAPID_PRIVATE_KEY aren't set, the server makes a pair once and keeps it
// in the AppSetting table, so nothing needs setting up on Render.

let ready = null;

async function setting(key) {
  return (await prisma.appSetting.findUnique({ where: { key } }))?.value ?? null;
}

async function loadKeys() {
  let publicKey = process.env.VAPID_PUBLIC_KEY;
  let privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) {
    publicKey = await setting("vapidPublicKey");
    privateKey = await setting("vapidPrivateKey");
    if (!publicKey || !privateKey) {
      const keys = webpush.generateVAPIDKeys();
      // Another server instance may have saved a pair at the same moment;
      // whichever pair is in the table is the one everyone uses.
      await prisma.appSetting.createMany({
        data: [
          { key: "vapidPublicKey", value: keys.publicKey },
          { key: "vapidPrivateKey", value: keys.privateKey },
        ],
        skipDuplicates: true,
      });
      publicKey = await setting("vapidPublicKey");
      privateKey = await setting("vapidPrivateKey");
    }
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@tms.example", publicKey, privateKey);
  return { publicKey };
}

export function pushKeys() {
  ready ??= loadKeys().catch((err) => {
    ready = null; // try again next time
    throw err;
  });
  return ready;
}

// Sends a notification to every device of the given users. Never throws and
// never delays the API's answer: a failed notification must not fail the
// action that caused it. Devices that unsubscribed are removed.
export function notify(userIds, { title, body, url = "/" }) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return;
  (async () => {
    await pushKeys();
    const subs = await prisma.pushSubscription.findMany({ where: { userId: { in: ids } } });
    const payload = JSON.stringify({ title, body, url });
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 24 * 3600 });
        } catch (err) {
          if (err.statusCode === 404 || err.statusCode === 410) {
            await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => {});
          } else {
            console.warn(`Push to user ${s.userId} failed: ${err.statusCode ?? ""} ${err.message}`);
          }
        }
      }),
    );
  })().catch((err) => console.warn("Push notifications failed:", err.message));
}

// Who to tell about a request: its tenant, the property's landlord and verifier.
export async function requestPeople(requestId) {
  const r = await prisma.maintenanceRequest.findUnique({
    where: { id: requestId },
    select: { tenantId: true, title: true, unit: { select: { property: { select: { landlordId: true, verifierId: true } } } } },
  });
  return r && { tenant: r.tenantId, landlord: r.unit.property.landlordId, verifier: r.unit.property.verifierId, title: r.title };
}
