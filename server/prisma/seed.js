// Demo data so the app has something to show on first run.
// Run with: npx prisma db seed
// Every demo account uses the password: Password123
import bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/db.js";

const hours = (h) => new Date(Date.now() - h * 3600 * 1000);

async function main() {
  // Clear old demo data (children first because of foreign keys).
  await prisma.pushSubscription.deleteMany();
  await prisma.moveOutCharge.deleteMany();
  await prisma.moveOut.deleteMany();
  await prisma.conditionNote.deleteMany();
  await prisma.followUp.deleteMany();
  await prisma.charge.deleteMany();
  await prisma.priorityOverride.deleteMany();
  await prisma.statusHistory.deleteMany();
  await prisma.requestPhoto.deleteMany();
  await prisma.maintenanceRequest.deleteMany();
  await prisma.unit.deleteMany();
  await prisma.property.deleteMany();
  await prisma.user.deleteMany();

  // Restart ids at 1 so the demo data always has the same ids
  // (the Postman collection relies on unit 4 and property 1).
  for (const table of ["PushSubscription", "MoveOutCharge", "MoveOut", "ConditionNote", "FollowUp", "Charge", "PriorityOverride", "StatusHistory", "RequestPhoto", "MaintenanceRequest", "Unit", "Property", "User"]) {
    await prisma.$executeRawUnsafe(`ALTER TABLE \`${table}\` AUTO_INCREMENT = 1`);
  }

  const passwordHash = await bcrypt.hash("Password123", 10);

  const landlord = await prisma.user.create({
    data: { name: "Grace Wanjiru", email: "landlord@tms.test", phone: "0712000001", passwordHash, role: "LANDLORD" },
  });

  const tenants = [];
  for (const [name, email, phone] of [
    ["Brian Otieno", "brian@tms.test", "0712000002"],
    ["Faith Chebet", "faith@tms.test", "0712000003"],
    ["Kevin Mwangi", "kevin@tms.test", "0712000004"],
  ]) {
    tenants.push(await prisma.user.create({ data: { name, email, phone, passwordHash, role: "TENANT" } }));
  }

  // The independent third party who follows up on jobs (draft 3).
  const verifier = await prisma.user.create({
    data: { name: "Peter Kamau", email: "verifier@tms.test", phone: "0712000005", passwordHash, role: "VERIFIER" },
  });

  const property = await prisma.property.create({
    data: { name: "Kimathi Court", location: "Nyeri, Kamakwa Road", landlordId: landlord.id, verifierId: verifier.id },
  });

  const units = [];
  for (const [i, label] of ["A1", "A2", "B1", "B2"].entries()) {
    units.push(
      await prisma.unit.create({
        // Each occupied unit holds a KES 10,000 deposit.
        data: { label, propertyId: property.id, tenantId: tenants[i]?.id ?? null, depositAmount: tenants[i] ? 10000 : 0 },
      }),
    );
  }

  const samples = [
    {
      t: 0, title: "Water leaking from ceiling", category: "PLUMBING", locationInUnit: "bathroom",
      description: "Water is dripping from the bathroom ceiling near the light fitting since morning.",
      priority: "HIGH", aiPriority: "HIGH", aiConfidence: 0.91, prioritySource: "AI", status: "SUBMITTED", ago: 2,
    },
    {
      t: 1, title: "Kitchen socket sparks", category: "ELECTRICAL", locationInUnit: "kitchen",
      description: "The socket next to the fridge sparks when I plug in the kettle.",
      priority: "HIGH", aiPriority: "HIGH", aiConfidence: 0.87, prioritySource: "AI", status: "ASSIGNED", ago: 30,
    },
    {
      t: 2, title: "Wardrobe door hinge loose", category: "OTHER", locationInUnit: "bedroom",
      description: "The left wardrobe door hinge is loose and the door does not close well.",
      priority: "LOW", aiPriority: "LOW", aiConfidence: 0.78, prioritySource: "AI", status: "IN_PROGRESS", ago: 70,
    },
    {
      t: 0, title: "Front door lock stiff", category: "SECURITY", locationInUnit: "front door",
      description: "The main door lock is very stiff and sometimes the key does not turn.",
      priority: "HIGH", aiPriority: "MEDIUM", aiConfidence: 0.55, prioritySource: "LANDLORD", status: "RESOLVED", ago: 120,
      rating: 4, feedback: "Lock works well now. Took a day longer than I hoped.",
    },
    {
      t: 0, title: "Bedroom window won't close", category: "STRUCTURAL", locationInUnit: "bedroom",
      description: "The bedroom window frame is stuck and the window does not close fully at night.",
      priority: "MEDIUM", aiPriority: "MEDIUM", aiConfidence: 0.72, prioritySource: "AI", status: "WORK_DONE", ago: 100,
    },
    // A low rating, so the verifier's queue has a follow-up to do.
    {
      t: 1, title: "Bathroom light flickering", category: "ELECTRICAL", locationInUnit: "bathroom",
      description: "The bathroom light flickers on and off when it is switched on.",
      priority: "LOW", aiPriority: "LOW", aiConfidence: 0.69, prioritySource: "AI", status: "RESOLVED", ago: 160,
      rating: 2, feedback: "It still flickers sometimes, and the electrician came two days late.",
    },
    // Tenant pays: one quote waiting for Faith's answer, one finished job
    // charged to Kevin's deposit.
    {
      t: 1, title: "Kitchen window pane cracked", category: "STRUCTURAL", locationInUnit: "kitchen",
      description: "The kitchen window glass cracked when the children's ball hit it.",
      priority: "MEDIUM", aiPriority: "MEDIUM", aiConfidence: 0.66, prioritySource: "AI", status: "QUOTED", ago: 30,
      quote: { payer: "TENANT", total: 1800, tenant: 1800, reason: "Glass broken by a ball, tenant damage" },
    },
    {
      t: 2, title: "Kitchen sink blocked", category: "PLUMBING", locationInUnit: "kitchen",
      description: "The kitchen sink is blocked and water drains very slowly.",
      priority: "MEDIUM", aiPriority: "MEDIUM", aiConfidence: 0.81, prioritySource: "AI", status: "RESOLVED", ago: 200,
      rating: 5, feedback: "Plumber was quick and clear about the cooking fat.",
      quote: { payer: "SHARED", total: 2000, tenant: 1000, reason: "Blocked by cooking fat, shared with the landlord", charge: 1000, method: "DEPOSIT", finalCost: 1800 },
    },
  ];

  for (const s of samples) {
    const tenant = tenants[s.t];
    const unit = units[s.t];
    const req = await prisma.maintenanceRequest.create({
      data: {
        clientId: randomUUID(),
        title: s.title,
        description: s.description,
        category: s.category,
        locationInUnit: s.locationInUnit,
        status: s.status,
        priority: s.priority,
        aiPriority: s.aiPriority,
        aiConfidence: s.aiConfidence,
        prioritySource: s.prioritySource,
        tenantId: tenant.id,
        unitId: unit.id,
        reportedAt: hours(s.ago),
        workDoneAt: ["WORK_DONE", "RESOLVED"].includes(s.status) ? hours(s.ago - 24) : null,
        resolvedAt: s.status === "RESOLVED" ? hours(s.ago - 30) : null,
        rating: s.rating ?? null,
        feedback: s.feedback ?? null,
        ...(s.quote && {
          payer: s.quote.payer,
          quoteAmount: s.quote.total,
          quoteTenantAmount: s.quote.tenant,
          chargeReason: s.quote.reason,
          quotedAt: hours(s.ago - 4),
          finalCost: s.quote.finalCost ?? null,
          tenantCharge: s.quote.charge ?? null,
          chargeMethod: s.quote.method ?? null,
        }),
      },
    });

    if (s.quote?.charge) {
      await prisma.charge.create({
        data: { requestId: req.id, tenantId: tenant.id, unitId: unit.id, amount: s.quote.charge, reason: s.quote.reason, method: s.quote.method },
      });
    }

    // Status timeline up to the current status. The tenant submits, answers
    // any quote and, at the end, confirms the fix; the landlord does the rest.
    const flow = s.quote
      ? ["SUBMITTED", "ASSIGNED", "QUOTED", "IN_PROGRESS", "WORK_DONE", "RESOLVED"]
      : ["SUBMITTED", "ASSIGNED", "IN_PROGRESS", "WORK_DONE", "RESOLVED"];
    const kes = (n) => `KES ${n.toLocaleString("en-KE")}`;
    const notes = {
      QUOTED: s.quote && `Quote: ${kes(s.quote.total)}, tenant pays ${kes(s.quote.tenant)}. Reason: ${s.quote.reason}`,
      IN_PROGRESS: s.quote && `Tenant accepted the quote (pays up to ${kes(s.quote.tenant)}).`,
      WORK_DONE: s.quote?.charge && `Final cost ${kes(s.quote.finalCost)}. Tenant pays ${kes(s.quote.charge)}, from the deposit.`,
      RESOLVED:
        `Tenant confirmed the fix and rated it ${s.rating}/5.` + (s.quote?.charge ? ` ${kes(s.quote.charge)} charged, from the deposit.` : ""),
    };
    const upTo = flow.indexOf(s.status);
    for (let i = 0; i <= upTo; i++) {
      const byTenant = i === 0 || flow[i] === "RESOLVED" || (s.quote && flow[i] === "IN_PROGRESS");
      await prisma.statusHistory.create({
        data: {
          requestId: req.id,
          fromStatus: i === 0 ? null : flow[i - 1],
          toStatus: flow[i],
          note: notes[flow[i]] || null,
          changedById: byTenant ? tenant.id : landlord.id,
        },
      });
    }

    if (s.prioritySource === "LANDLORD") {
      await prisma.priorityOverride.create({
        data: {
          requestId: req.id,
          fromPriority: s.aiPriority,
          toPriority: s.priority,
          reason: "Tenant could be locked out, treat as urgent",
          changedById: landlord.id,
        },
      });
    }
  }

  console.log(`Seeded: 1 landlord, 1 verifier, 3 tenants, 1 property, 4 units, ${samples.length} requests`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
