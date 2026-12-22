// End-to-end API tests. They call the real running server.
//
// Before running:  npm run db:seed   (fresh demo data)
//                  npm run dev       (in another terminal)
// Then:            npm run test:api
//
// The tests add data, so run `npm run db:seed` again afterwards for a clean demo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const BASE = process.env.API_URL || "http://localhost:4000";

async function api(method, path, { token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

const login = async (email) => (await api("POST", "/api/auth/login", { body: { email, password: "Password123" } })).data.token;

const newRequest = (overrides = {}) => ({
  clientId: randomUUID(),
  title: "Pipe burst in kitchen",
  description: "Water is flooding the kitchen floor from under the sink",
  category: "PLUMBING",
  locationInUnit: "kitchen",
  ...overrides,
});

let landlord, brian, faith;

test("health check", async () => {
  const { status, data } = await api("GET", "/api/health");
  assert.equal(status, 200);
  assert.equal(data.database, "connected");
});

test("login: wrong password is rejected, right password returns a token", async () => {
  const bad = await api("POST", "/api/auth/login", { body: { email: "brian@tms.test", password: "nope" } });
  assert.equal(bad.status, 401);

  const good = await api("POST", "/api/auth/login", { body: { email: "brian@tms.test", password: "Password123" } });
  assert.equal(good.status, 200);
  assert.ok(good.data.token);
  assert.equal(good.data.user.role, "TENANT");
  assert.equal(good.data.user.passwordHash, undefined, "password hash must never be sent");

  landlord = await login("landlord@tms.test");
  brian = await login("brian@tms.test");
  faith = await login("faith@tms.test");
});

test("protected routes need a token", async () => {
  assert.equal((await api("GET", "/api/requests")).status, 401);
  assert.equal((await api("GET", "/api/requests", { token: "garbage" })).status, 401);
});

test("me: tenant sees their unit", async () => {
  const { data } = await api("GET", "/api/auth/me", { token: brian });
  assert.equal(data.unit.label, "A1");
  assert.equal(data.unit.property.name, "Kimathi Court");
});

test("register: validates input and blocks duplicate emails", async () => {
  const bad = await api("POST", "/api/auth/register", { body: { name: "X", email: "not-an-email", password: "123", role: "TENANT" } });
  assert.equal(bad.status, 400);
  assert.ok(bad.data.details.length >= 3);

  const dup = await api("POST", "/api/auth/register", {
    body: { name: "Brian Again", email: "brian@tms.test", password: "Password123", role: "TENANT" },
  });
  assert.equal(dup.status, 409);
});

test("tenant creates a request and gets a priority (from the AI, or the keyword rule if the AI is off)", async () => {
  const { status, data } = await api("POST", "/api/requests", { token: brian, body: newRequest() });
  assert.equal(status, 201);
  assert.equal(data.request.status, "SUBMITTED");
  assert.equal(data.request.priority, "HIGH");
  assert.ok(["AI", "RULE"].includes(data.request.prioritySource));
});

test("offline sync: sending the same clientId twice saves it once", async () => {
  const body = newRequest({ title: "Bedroom window will not close", description: "The bedroom window latch is broken and it won't close", category: "STRUCTURAL" });
  const first = await api("POST", "/api/requests", { token: brian, body });
  const second = await api("POST", "/api/requests", { token: brian, body });
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.equal(second.data.duplicate, true);
  assert.equal(second.data.request.id, first.data.request.id);
});

test("offline sync: reportedAt keeps the time the tenant pressed submit", async () => {
  const reportedAt = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  const { data } = await api("POST", "/api/requests", { token: brian, body: newRequest({ reportedAt }) });
  assert.equal(new Date(data.request.reportedAt).toISOString(), reportedAt);
  assert.ok(new Date(data.request.createdAt) > new Date(reportedAt));
});

test("landlord cannot create requests; bad input is rejected", async () => {
  assert.equal((await api("POST", "/api/requests", { token: landlord, body: newRequest() })).status, 403);
  const bad = await api("POST", "/api/requests", { token: brian, body: { clientId: "x", title: "", category: "FOOD" } });
  assert.equal(bad.status, 400);
});

test("tenants only see their own requests", async () => {
  const mine = await api("GET", "/api/requests", { token: faith });
  assert.ok(mine.data.requests.length > 0);
  assert.ok(mine.data.requests.every((r) => r.tenant.name === "Faith Chebet"));

  const briansList = await api("GET", "/api/requests", { token: brian });
  const someoneElses = briansList.data.requests[0].id;
  assert.equal((await api("GET", `/api/requests/${someoneElses}`, { token: faith })).status, 404);
});

test("landlord list: open requests first, HIGH before MEDIUM before LOW", async () => {
  const { data } = await api("GET", "/api/requests", { token: landlord });
  const open = new Set(["SUBMITTED", "ASSIGNED", "QUOTED", "DISPUTED", "IN_PROGRESS", "WORK_DONE"]);
  const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 };
  for (let i = 1; i < data.requests.length; i++) {
    const a = data.requests[i - 1];
    const b = data.requests[i];
    const key = (r) => [open.has(r.status) ? 0 : 1, rank[r.priority]];
    const [ka, kb] = [key(a), key(b)];
    assert.ok(ka[0] < kb[0] || (ka[0] === kb[0] && ka[1] <= kb[1]), `wrong order at position ${i}`);
  }
});

test("status: landlord moves it along to WORK_DONE, invalid jumps are blocked, timeline is kept", async () => {
  const { data } = await api("POST", "/api/requests", { token: faith, body: newRequest({ title: "Kitchen tap dripping", description: "The kitchen tap keeps dripping all night long" }) });
  const id = data.request.id;

  assert.equal((await api("PATCH", `/api/requests/${id}/status`, { token: landlord, body: { status: "IN_PROGRESS" } })).status, 400);
  assert.equal((await api("PATCH", `/api/requests/${id}/status`, { token: faith, body: { status: "ASSIGNED" } })).status, 403);

  for (const status of ["ASSIGNED", "IN_PROGRESS", "WORK_DONE"]) {
    const r = await api("PATCH", `/api/requests/${id}/status`, { token: landlord, body: { status, note: `Moved to ${status}` } });
    assert.equal(r.status, 200);
  }

  const detail = await api("GET", `/api/requests/${id}`, { token: faith });
  assert.deepEqual(detail.data.request.history.map((h) => h.toStatus), ["SUBMITTED", "ASSIGNED", "IN_PROGRESS", "WORK_DONE"]);
  assert.equal(detail.data.request.status, "WORK_DONE");
  assert.ok(detail.data.request.workDoneAt);
  assert.equal(detail.data.request.resolvedAt, null);
});

// Puts a new request for faith through to WORK_DONE and returns its id.
async function workDoneRequest(title) {
  const { data } = await api("POST", "/api/requests", { token: faith, body: newRequest({ title, description: `${title}, please send someone to fix it` }) });
  for (const status of ["ASSIGNED", "IN_PROGRESS", "WORK_DONE"]) {
    await api("PATCH", `/api/requests/${data.request.id}/status`, { token: landlord, body: { status } });
  }
  return data.request.id;
}

test("landlord can never close a request", async () => {
  const id = await workDoneRequest("Bathroom tap loose");
  const r = await api("PATCH", `/api/requests/${id}/status`, { token: landlord, body: { status: "RESOLVED" } });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /Only the tenant can close/);
  assert.equal((await api("POST", `/api/requests/${id}/confirm`, { token: landlord, body: { rating: 5 } })).status, 403);
});

test("tenant confirms the fix with a rating, which closes the request", async () => {
  const id = await workDoneRequest("Shower head blocked");

  assert.equal((await api("POST", `/api/requests/${id}/confirm`, { token: faith, body: { rating: 6 } })).status, 400);
  assert.equal((await api("POST", `/api/requests/${id}/confirm`, { token: faith, body: {} })).status, 400);
  assert.equal((await api("POST", `/api/requests/${id}/confirm`, { token: brian, body: { rating: 5 } })).status, 404, "someone else's request");

  const r = await api("POST", `/api/requests/${id}/confirm`, { token: faith, body: { rating: 4, feedback: "Works now, thanks" } });
  assert.equal(r.status, 200);
  assert.equal(r.data.request.status, "RESOLVED");
  assert.equal(r.data.request.rating, 4);
  assert.ok(r.data.request.resolvedAt);

  // Can't confirm twice, or reject after confirming.
  assert.equal((await api("POST", `/api/requests/${id}/confirm`, { token: faith, body: { rating: 5 } })).status, 400);
  assert.equal((await api("POST", `/api/requests/${id}/reject`, { token: faith, body: { reason: "Changed my mind" } })).status, 400);

  const detail = await api("GET", `/api/requests/${id}`, { token: faith });
  const last = detail.data.request.history.at(-1);
  assert.equal(last.toStatus, "RESOLVED");
  assert.equal(last.changedBy.role, "TENANT");
});

test("tenant says not fixed: back to IN_PROGRESS, counted, reason on the timeline", async () => {
  const id = await workDoneRequest("Sink drain slow");

  assert.equal((await api("POST", `/api/requests/${id}/reject`, { token: faith, body: { reason: "no" } })).status, 400, "reason too short");

  const r = await api("POST", `/api/requests/${id}/reject`, { token: faith, body: { reason: "Still drains very slowly" } });
  assert.equal(r.status, 200);
  assert.equal(r.data.request.status, "IN_PROGRESS");
  assert.equal(r.data.request.reopenCount, 1);

  const detail = await api("GET", `/api/requests/${id}`, { token: faith });
  assert.match(detail.data.request.history.at(-1).note, /Still drains very slowly/);

  // The landlord fixes it again and the tenant confirms.
  assert.equal((await api("PATCH", `/api/requests/${id}/status`, { token: landlord, body: { status: "WORK_DONE" } })).status, 200);
  const ok = await api("POST", `/api/requests/${id}/confirm`, { token: faith, body: { rating: 3 } });
  assert.equal(ok.data.request.status, "RESOLVED");
  assert.equal(ok.data.request.reopenCount, 1);
});

test("tenant can't confirm before the work is marked done", async () => {
  const { data } = await api("POST", "/api/requests", { token: faith, body: newRequest({ title: "Light bulb out", description: "The corridor light bulb has blown" }) });
  assert.equal((await api("POST", `/api/requests/${data.request.id}/confirm`, { token: faith, body: { rating: 5 } })).status, 400);
});

test("tenant can cancel only while SUBMITTED", async () => {
  const { data } = await api("POST", "/api/requests", { token: faith, body: newRequest({ title: "Duplicate report", description: "Sent this by mistake, please ignore" }) });
  const r = await api("PATCH", `/api/requests/${data.request.id}/status`, { token: faith, body: { status: "CANCELLED" } });
  assert.equal(r.status, 200);
  assert.equal(r.data.request.status, "CANCELLED");
});

test("landlord overrides the priority and the change is logged", async () => {
  const { data } = await api("POST", "/api/requests", { token: brian, body: newRequest({ title: "Paint peeling", description: "Paint is peeling off the bedroom wall", category: "OTHER" }) });
  const id = data.request.id;
  assert.equal(data.request.priority, "LOW");

  assert.equal((await api("PATCH", `/api/requests/${id}/priority`, { token: brian, body: { priority: "HIGH" } })).status, 403);

  const r = await api("PATCH", `/api/requests/${id}/priority`, { token: landlord, body: { priority: "MEDIUM", reason: "Damp may be behind it" } });
  assert.equal(r.status, 200);
  assert.equal(r.data.request.priority, "MEDIUM");
  assert.equal(r.data.request.prioritySource, "LANDLORD");

  const detail = await api("GET", `/api/requests/${id}`, { token: landlord });
  assert.equal(detail.data.request.overrides.length, 1);
  assert.equal(detail.data.request.overrides[0].fromPriority, "LOW");
});

test("new tenant: blocked until the landlord links them to a unit", async () => {
  const email = `new-${Date.now()}@tms.test`;
  const reg = await api("POST", "/api/auth/register", { body: { name: "New Tenant", email, password: "Password123", role: "TENANT" } });
  assert.equal(reg.status, 201);
  const token = reg.data.token;

  assert.equal((await api("POST", "/api/requests", { token, body: newRequest() })).status, 403);

  const props = await api("GET", "/api/properties", { token: landlord });
  const vacant = props.data.properties[0].units.find((u) => !u.tenant);
  assert.ok(vacant, "seed data should have a vacant unit");

  const link = await api("PUT", `/api/units/${vacant.id}/tenant`, { token: landlord, body: { tenantEmail: email } });
  assert.equal(link.status, 200);

  assert.equal((await api("POST", "/api/requests", { token, body: newRequest() })).status, 201);

  // Put the unit back to vacant so the test can run again.
  await api("PUT", `/api/units/${vacant.id}/tenant`, { token: landlord, body: { tenantEmail: null } });
});

test("unknown endpoints return 404", async () => {
  assert.equal((await api("GET", "/api/nothing-here")).status, 404);
});

// ---------- photos (objective 3) ----------

// A real 1x1 pixel PNG, so the upload is a valid image.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function uploadPhotos(token, requestId, files) {
  const form = new FormData();
  for (const f of files) form.append("photos", new Blob([f.data], { type: f.type }), f.name);
  const res = await fetch(`${BASE}/api/requests/${requestId}/photos`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

test("photos: tenant attaches photos and they show on the request", async () => {
  const { data } = await api("POST", "/api/requests", { token: brian, body: newRequest({ title: "Leak with photo" }) });
  const id = data.request.id;

  const up = await uploadPhotos(brian, id, [
    { data: PNG, type: "image/png", name: "leak1.png" },
    { data: PNG, type: "image/png", name: "leak2.png" },
  ]);
  assert.equal(up.status, 201);
  assert.equal(up.data.photos.length, 2);

  // The photo file can be downloaded.
  const url = up.data.photos[0].url;
  const img = await fetch(url.startsWith("http") ? url : BASE + url);
  assert.equal(img.status, 200);

  const detail = await api("GET", `/api/requests/${id}`, { token: landlord });
  assert.equal(detail.data.request.photos.length, 2);
  assert.equal(detail.data.request.photoCount, 2);

  // Tenant removes one.
  const del = await fetch(`${BASE}/api/requests/${id}/photos/${up.data.photos[0].id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${brian}` },
  });
  assert.equal(del.status, 204);
  assert.equal((await api("GET", `/api/requests/${id}`, { token: brian })).data.request.photos.length, 1);
});

test("photos: wrong file types, too many photos and other people's requests are rejected", async () => {
  const { data } = await api("POST", "/api/requests", { token: brian, body: newRequest({ title: "Photo limits" }) });
  const id = data.request.id;

  const text = await uploadPhotos(brian, id, [{ data: Buffer.from("hello"), type: "text/plain", name: "note.txt" }]);
  assert.equal(text.status, 400);

  const four = await uploadPhotos(brian, id, Array.from({ length: 4 }, (_, i) => ({ data: PNG, type: "image/png", name: `p${i}.png` })));
  assert.equal(four.status, 400);

  assert.equal((await uploadPhotos(faith, id, [{ data: PNG, type: "image/png", name: "x.png" }])).status, 404);
  assert.equal((await uploadPhotos(landlord, id, [{ data: PNG, type: "image/png", name: "x.png" }])).status, 403);

  // 5 photos is the maximum per request.
  await uploadPhotos(brian, id, Array.from({ length: 3 }, (_, i) => ({ data: PNG, type: "image/png", name: `a${i}.png` })));
  await uploadPhotos(brian, id, Array.from({ length: 2 }, (_, i) => ({ data: PNG, type: "image/png", name: `b${i}.png` })));
  const sixth = await uploadPhotos(brian, id, [{ data: PNG, type: "image/png", name: "c.png" }]);
  assert.equal(sixth.status, 400);
});

// ---------- quotes and charges (draft 3, step 2) ----------

let kevin;

// A new request for kevin, set to the given priority by the landlord so the
// test doesn't depend on what the AI or the keyword rules decide.
async function kevinRequest(title, priority = "MEDIUM") {
  kevin ??= await login("kevin@tms.test");
  const { data } = await api("POST", "/api/requests", { token: kevin, body: newRequest({ title, description: `${title}, please have a look at it` }) });
  if (data.request.priority !== priority) {
    await api("PATCH", `/api/requests/${data.request.id}/priority`, { token: landlord, body: { priority, reason: "Set for the test" } });
  }
  return data.request.id;
}
const quote = (id, body) => api("POST", `/api/requests/${id}/quote`, { token: landlord, body });
const answer = (id, choice, note) => api("POST", `/api/requests/${id}/quote-response`, { token: kevin, body: { choice, note } });
const charges = async () => (await api("GET", "/api/charges", { token: kevin })).data;

test("quote: only the landlord sends one, amounts are checked, work can't start until the tenant answers", async () => {
  const id = await kevinRequest("Curtain rail pulled off");
  assert.equal((await quote(id, { payer: "SHARED", totalAmount: 1000, tenantAmount: 1000, reason: "Pulled off by tenant" })).status, 400, "shared needs a smaller share");
  assert.equal((await quote(id, { payer: "TENANT", totalAmount: 0, reason: "Pulled off by tenant" })).status, 400);
  assert.equal((await quote(id, { payer: "TENANT", totalAmount: 800 })).status, 400, "needs a reason");
  assert.equal((await api("POST", `/api/requests/${id}/quote`, { token: kevin, body: { payer: "TENANT", totalAmount: 800, reason: "Pulled off by tenant" } })).status, 403);

  const q = await quote(id, { payer: "TENANT", totalAmount: 800, reason: "Pulled off by tenant" });
  assert.equal(q.status, 200);
  assert.equal(q.data.request.status, "QUOTED");
  assert.equal(q.data.request.quoteTenantAmount, 800);
  assert.equal((await api("PATCH", `/api/requests/${id}/status`, { token: landlord, body: { status: "IN_PROGRESS" } })).status, 400);
});

test("tenant accepts a quote: charge can't go above it, and is recorded when the fix is confirmed", async () => {
  const before = await charges();
  const id = await kevinRequest("Toilet seat cracked");
  await quote(id, { payer: "TENANT", totalAmount: 2500, reason: "Cracked by the tenant standing on it" });
  assert.equal((await answer(id, "ACCEPT")).data.request.status, "IN_PROGRESS");

  const done = (body) => api("PATCH", `/api/requests/${id}/status`, { token: landlord, body: { status: "WORK_DONE", ...body } });
  assert.equal((await done({})).status, 400, "tenant's charge is required");
  assert.equal((await done({ tenantCharge: 3000, chargeMethod: "DEPOSIT" })).status, 400, "above the quote");
  assert.equal((await done({ tenantCharge: 2000 })).status, 400, "needs a method");
  assert.equal((await done({ tenantCharge: 2000, chargeMethod: "DEPOSIT", finalCost: 2200 })).status, 200);

  // Nothing is charged until the tenant confirms.
  assert.equal((await charges()).charges.length, before.charges.length);
  const ok = await api("POST", `/api/requests/${id}/confirm`, { token: kevin, body: { rating: 4 } });
  assert.equal(ok.data.request.status, "RESOLVED");

  const after = await charges();
  assert.equal(after.charges.length, before.charges.length + 1);
  assert.equal(after.charges[0].amount, 2000);
  assert.equal(after.charges[0].request.id, id);
  assert.equal(after.depositLeft, before.depositLeft - 2000);

  // The landlord sees the same balance on the unit.
  const { data } = await api("GET", "/api/properties", { token: landlord });
  const unit = data.properties.flatMap((p) => p.units).find((u) => u.tenant?.email === "kevin@tms.test");
  assert.equal(unit.depositLeft, after.depositLeft);

  const detail = await api("GET", `/api/requests/${id}`, { token: kevin });
  assert.equal(detail.data.request.charge.amount, 2000);
});

test("landlord pays: the tenant can't be charged", async () => {
  const before = await charges();
  const id = await kevinRequest("Ceiling paint peeling");
  for (const status of ["ASSIGNED", "IN_PROGRESS"]) await api("PATCH", `/api/requests/${id}/status`, { token: landlord, body: { status } });
  const bad = await api("PATCH", `/api/requests/${id}/status`, { token: landlord, body: { status: "WORK_DONE", tenantCharge: 500, chargeMethod: "NEXT_RENT" } });
  assert.equal(bad.status, 400);
  assert.equal((await api("PATCH", `/api/requests/${id}/status`, { token: landlord, body: { status: "WORK_DONE", finalCost: 3000 } })).status, 200);
  await api("POST", `/api/requests/${id}/confirm`, { token: kevin, body: { rating: 5 } });
  assert.equal((await charges()).charges.length, before.charges.length);
});

test("dispute: needs a reason, then the landlord sends a new quote or pays", async () => {
  const id = await kevinRequest("Door handle broken");
  await quote(id, { payer: "TENANT", totalAmount: 1500, reason: "Handle broken by the tenant" });
  assert.equal((await answer(id, "DISPUTE")).status, 400);
  assert.equal((await answer(id, "DISPUTE", "It was already loose when I moved in")).data.request.status, "DISPUTED");

  const again = await quote(id, { payer: "SHARED", totalAmount: 1500, tenantAmount: 500, reason: "Handle was old, sharing the cost" });
  assert.equal(again.data.request.status, "QUOTED");
  await answer(id, "DISPUTE", "I still don't think I should pay");

  const pays = await api("POST", `/api/requests/${id}/landlord-pays`, { token: landlord, body: { note: "Fair enough" } });
  assert.equal(pays.data.request.status, "IN_PROGRESS");
  assert.equal(pays.data.request.payer, "LANDLORD");
  assert.equal(pays.data.request.quoteTenantAmount, null);
});

test("fix it myself needs a photo, leave it closes the request, and neither is allowed for high priority", async () => {
  const id = await kevinRequest("Shelf bracket loose", "LOW");
  await quote(id, { payer: "TENANT", totalAmount: 600, reason: "Overloaded by the tenant" });
  assert.equal((await answer(id, "FIX_MYSELF", "I screwed it back in")).status, 400, "no photo yet");
  assert.equal((await uploadPhotos(kevin, id, [{ data: PNG, type: "image/png", name: "fixed.png" }])).status, 201);
  const fixed = await answer(id, "FIX_MYSELF", "I screwed it back in");
  assert.equal(fixed.data.request.status, "FIXED_BY_TENANT");
  assert.equal((await uploadPhotos(kevin, id, [{ data: PNG, type: "image/png", name: "late.png" }])).status, 400, "closed now");

  const id2 = await kevinRequest("Small scratch on wall", "LOW");
  await quote(id2, { payer: "TENANT", totalAmount: 400, reason: "Scratched by tenant furniture" });
  assert.equal((await answer(id2, "LEAVE", "I can live with it")).data.request.status, "DECLINED_BY_TENANT");

  const id3 = await kevinRequest("Exposed wire in socket", "HIGH");
  await quote(id3, { payer: "TENANT", totalAmount: 900, reason: "Socket cover broken by tenant" });
  assert.equal((await answer(id3, "LEAVE")).status, 400);
  assert.equal((await answer(id3, "FIX_MYSELF", "I taped it")).status, 400);
  assert.equal((await answer(id3, "ACCEPT")).data.request.status, "IN_PROGRESS");
});

test("deposit: the landlord records it and the tenant sees what's left", async () => {
  const { data } = await api("GET", "/api/properties", { token: landlord });
  const unit = data.properties.flatMap((p) => p.units).find((u) => u.tenant?.email === "kevin@tms.test");
  const before = await charges();

  assert.equal((await api("PUT", `/api/units/${unit.id}/deposit`, { token: landlord, body: { depositAmount: -5 } })).status, 400);
  assert.equal((await api("PUT", `/api/units/${unit.id}/deposit`, { token: kevin, body: { depositAmount: 15000 } })).status, 403);
  assert.equal((await api("PUT", `/api/units/${unit.id}/deposit`, { token: landlord, body: { depositAmount: 15000 } })).status, 200);
  const after = await charges();
  assert.equal(after.deposit, 15000);
  assert.equal(after.depositLeft, 15000 - before.fromDeposit);

  await api("PUT", `/api/units/${unit.id}/deposit`, { token: landlord, body: { depositAmount: before.deposit } });
});
