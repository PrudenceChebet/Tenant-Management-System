// Prepares a database on start-up (used on Render, and locally with
// `npm run db:setup`):
//   1. Creates any table that doesn't exist yet, from prisma/init.sql
//      (every statement there is CREATE TABLE IF NOT EXISTS).
//   2. Brings an older database up to date (see UPGRADES below), keeping
//      all its data.
//   3. If there are no users yet, adds the demo data (prisma/seed.js),
//      so the demo accounts work straight away.
// On later starts it finds everything done and changes nothing.
//
// Run: node prisma/setup-db.js

import { readFile } from "node:fs/promises";
import { prisma } from "../src/db.js";

async function tablesExist() {
  const rows = await prisma.$queryRawUnsafe(
    "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND LOWER(table_name) = 'user'",
  );
  return Number(rows[0].n) > 0;
}

// Changes made to the schema after the first deployment. Each one checks
// whether it is already done, so running this again is harmless.
// Enum values are only ever added at the end of the list, which every
// MySQL-compatible database (MySQL, MariaDB, TiDB) can do in place.
// The newest value is checked for, so a database from any earlier step
// gets every value it is missing.
const STATUS_ENUM =
  "ENUM('SUBMITTED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED', 'WORK_DONE', 'QUOTED', 'DISPUTED', 'FIXED_BY_TENANT', 'DECLINED_BY_TENANT')";
const NEWEST_STATUS = "DECLINED_BY_TENANT";

const UPGRADES = [
  // Request statuses (draft 3, steps 1 and 2).
  { table: "MaintenanceRequest", column: "status", needs: NEWEST_STATUS, sql: `MODIFY COLUMN \`status\` ${STATUS_ENUM} NOT NULL DEFAULT 'SUBMITTED'` },
  { table: "StatusHistory", column: "fromStatus", needs: NEWEST_STATUS, sql: `MODIFY COLUMN \`fromStatus\` ${STATUS_ENUM} NULL` },
  { table: "StatusHistory", column: "toStatus", needs: NEWEST_STATUS, sql: `MODIFY COLUMN \`toStatus\` ${STATUS_ENUM} NOT NULL` },

  // Draft 3, step 1: the tenant confirms the fix before a request closes.
  { table: "MaintenanceRequest", column: "workDoneAt", sql: "ADD COLUMN `workDoneAt` DATETIME(3) NULL" },
  { table: "MaintenanceRequest", column: "rating", sql: "ADD COLUMN `rating` INT NULL" },
  { table: "MaintenanceRequest", column: "feedback", sql: "ADD COLUMN `feedback` VARCHAR(500) NULL" },
  { table: "MaintenanceRequest", column: "reopenCount", sql: "ADD COLUMN `reopenCount` INT NOT NULL DEFAULT 0" },

  // Draft 3, step 2: quotes, who pays, and the deposit. (The Charge table
  // itself is created from init.sql like any other missing table.)
  { table: "Unit", column: "depositAmount", sql: "ADD COLUMN `depositAmount` INT NOT NULL DEFAULT 0" },
  { table: "MaintenanceRequest", column: "payer", sql: "ADD COLUMN `payer` ENUM('LANDLORD', 'TENANT', 'SHARED') NOT NULL DEFAULT 'LANDLORD'" },
  { table: "MaintenanceRequest", column: "quoteAmount", sql: "ADD COLUMN `quoteAmount` INT NULL" },
  { table: "MaintenanceRequest", column: "quoteTenantAmount", sql: "ADD COLUMN `quoteTenantAmount` INT NULL" },
  { table: "MaintenanceRequest", column: "chargeReason", sql: "ADD COLUMN `chargeReason` VARCHAR(200) NULL" },
  { table: "MaintenanceRequest", column: "quotedAt", sql: "ADD COLUMN `quotedAt` DATETIME(3) NULL" },
  { table: "MaintenanceRequest", column: "finalCost", sql: "ADD COLUMN `finalCost` INT NULL" },
  { table: "MaintenanceRequest", column: "tenantCharge", sql: "ADD COLUMN `tenantCharge` INT NULL" },
  { table: "MaintenanceRequest", column: "chargeMethod", sql: "ADD COLUMN `chargeMethod` ENUM('DEPOSIT', 'NEXT_RENT') NULL" },
];

// The column's type as the database reports it, or null if it doesn't exist.
async function columnType(table, column) {
  const rows = await prisma.$queryRawUnsafe(
    "SELECT COLUMN_TYPE AS t FROM information_schema.columns WHERE table_schema = DATABASE() AND LOWER(table_name) = LOWER(?) AND column_name = ?",
    table,
    column,
  );
  return rows.length ? String(rows[0].t) : null;
}

async function upgrade() {
  let done = 0;
  for (const u of UPGRADES) {
    const type = await columnType(u.table, u.column);
    const needed = u.needs ? type !== null && !type.includes(u.needs) : type === null;
    if (!needed) continue;
    console.log(`Upgrading ${u.table}.${u.column}...`);
    await prisma.$executeRawUnsafe(`ALTER TABLE \`${u.table}\` ${u.sql}`);
    done++;
  }
  console.log(done ? `Applied ${done} database upgrade(s).` : "Database is up to date.");
}

async function main() {
  const fresh = !(await tablesExist());
  console.log(fresh ? "Creating database tables..." : "Database tables exist, checking for new ones...");
  const sql = await readFile(new URL("./init.sql", import.meta.url), "utf8");
  const statements = sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
    .filter(Boolean);
  // Every statement is CREATE TABLE IF NOT EXISTS, so existing tables are left alone.
  for (const statement of statements) await prisma.$executeRawUnsafe(statement);
  if (fresh) console.log(`Created ${statements.length} tables.`);

  await upgrade();

  const users = await prisma.user.count();
  if (users === 0) {
    console.log("No users yet, adding demo data...");
    await import("./seed.js"); // seed.js runs by itself and disconnects when done
  } else {
    console.log(`Database has ${users} users, leaving data as it is.`);
    await prisma.$disconnect();
  }
}

main().catch(async (err) => {
  console.error("Database setup failed:", err.message);
  await prisma.$disconnect();
  process.exit(1);
});
