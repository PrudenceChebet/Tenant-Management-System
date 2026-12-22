-- Creates the TMS tables on a new, empty database (used when deploying online).
-- Mirrors prisma/schema.prisma. If you change the schema, change this file too,
-- or locally run `npx prisma migrate dev` and copy the SQL it generates.
-- Run automatically by prisma/setup-db.js; safe to run twice (IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS `User` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(100) NOT NULL,
  `email` VARCHAR(150) NOT NULL,
  `phone` VARCHAR(20) NULL,
  `passwordHash` VARCHAR(191) NOT NULL,
  `role` ENUM('TENANT', 'LANDLORD', 'VERIFIER') NOT NULL,
  `active` BOOLEAN NOT NULL DEFAULT TRUE,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `User_email_key`(`email`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `Property` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(100) NOT NULL,
  `location` VARCHAR(150) NOT NULL,
  `landlordId` INT NOT NULL,
  `verifierId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `Property_landlordId_idx`(`landlordId`),
  INDEX `Property_verifierId_idx`(`verifierId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `Property_landlordId_fkey` FOREIGN KEY (`landlordId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `Unit` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `label` VARCHAR(20) NOT NULL,
  `propertyId` INT NOT NULL,
  `tenantId` INT NULL,
  `depositAmount` INT NOT NULL DEFAULT 0,
  `moveOutStartedAt` DATETIME(3) NULL,
  UNIQUE INDEX `Unit_tenantId_key`(`tenantId`),
  UNIQUE INDEX `Unit_propertyId_label_key`(`propertyId`, `label`),
  PRIMARY KEY (`id`),
  CONSTRAINT `Unit_propertyId_fkey` FOREIGN KEY (`propertyId`) REFERENCES `Property`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `Unit_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `MaintenanceRequest` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `clientId` VARCHAR(36) NOT NULL,
  `title` VARCHAR(120) NOT NULL,
  `description` TEXT NOT NULL,
  `category` ENUM('PLUMBING', 'ELECTRICAL', 'STRUCTURAL', 'SECURITY', 'APPLIANCE', 'PEST', 'OTHER') NOT NULL,
  `locationInUnit` VARCHAR(60) NULL,
  `status` ENUM('SUBMITTED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED', 'WORK_DONE', 'QUOTED', 'DISPUTED', 'FIXED_BY_TENANT', 'DECLINED_BY_TENANT', 'NOT_FIXED') NOT NULL DEFAULT 'SUBMITTED',
  `aiPriority` ENUM('HIGH', 'MEDIUM', 'LOW') NULL,
  `aiConfidence` DOUBLE NULL,
  `priority` ENUM('HIGH', 'MEDIUM', 'LOW') NOT NULL,
  `prioritySource` ENUM('AI', 'RULE', 'LANDLORD') NOT NULL,
  `tenantId` INT NOT NULL,
  `unitId` INT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `reportedAt` DATETIME(3) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  `resolvedAt` DATETIME(3) NULL,
  `workDoneAt` DATETIME(3) NULL,
  `rating` INT NULL,
  `feedback` VARCHAR(500) NULL,
  `reopenCount` INT NOT NULL DEFAULT 0,
  `payer` ENUM('LANDLORD', 'TENANT', 'SHARED') NOT NULL DEFAULT 'LANDLORD',
  `quoteAmount` INT NULL,
  `quoteTenantAmount` INT NULL,
  `chargeReason` VARCHAR(200) NULL,
  `quotedAt` DATETIME(3) NULL,
  `finalCost` INT NULL,
  `tenantCharge` INT NULL,
  `chargeMethod` ENUM('DEPOSIT', 'NEXT_RENT') NULL,
  `quoteUpheld` BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE INDEX `MaintenanceRequest_clientId_key`(`clientId`),
  INDEX `MaintenanceRequest_unitId_status_idx`(`unitId`, `status`),
  INDEX `MaintenanceRequest_tenantId_idx`(`tenantId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `MaintenanceRequest_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `MaintenanceRequest_unitId_fkey` FOREIGN KEY (`unitId`) REFERENCES `Unit`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `RequestPhoto` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `requestId` INT NOT NULL,
  `url` VARCHAR(500) NOT NULL,
  `publicId` VARCHAR(200) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `RequestPhoto_requestId_idx`(`requestId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `RequestPhoto_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `MaintenanceRequest`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `StatusHistory` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `requestId` INT NOT NULL,
  `fromStatus` ENUM('SUBMITTED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED', 'WORK_DONE', 'QUOTED', 'DISPUTED', 'FIXED_BY_TENANT', 'DECLINED_BY_TENANT', 'NOT_FIXED') NULL,
  `toStatus` ENUM('SUBMITTED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED', 'WORK_DONE', 'QUOTED', 'DISPUTED', 'FIXED_BY_TENANT', 'DECLINED_BY_TENANT', 'NOT_FIXED') NOT NULL,
  `note` VARCHAR(255) NULL,
  `changedById` INT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `StatusHistory_requestId_idx`(`requestId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `StatusHistory_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `MaintenanceRequest`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `StatusHistory_changedById_fkey` FOREIGN KEY (`changedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `PriorityOverride` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `requestId` INT NOT NULL,
  `fromPriority` ENUM('HIGH', 'MEDIUM', 'LOW') NOT NULL,
  `toPriority` ENUM('HIGH', 'MEDIUM', 'LOW') NOT NULL,
  `reason` VARCHAR(255) NULL,
  `changedById` INT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `PriorityOverride_requestId_idx`(`requestId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `PriorityOverride_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `MaintenanceRequest`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `PriorityOverride_changedById_fkey` FOREIGN KEY (`changedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `Charge` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `requestId` INT NOT NULL,
  `tenantId` INT NOT NULL,
  `unitId` INT NOT NULL,
  `amount` INT NOT NULL,
  `reason` VARCHAR(200) NOT NULL,
  `method` ENUM('DEPOSIT', 'NEXT_RENT') NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `Charge_requestId_key`(`requestId`),
  INDEX `Charge_tenantId_idx`(`tenantId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `Charge_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `MaintenanceRequest`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `Charge_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `Charge_unitId_fkey` FOREIGN KEY (`unitId`) REFERENCES `Unit`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `FollowUp` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `requestId` INT NOT NULL,
  `verifierId` INT NOT NULL,
  `method` ENUM('CALL', 'VISIT', 'IN_APP') NOT NULL,
  `notes` VARCHAR(500) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `FollowUp_requestId_idx`(`requestId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `FollowUp_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `MaintenanceRequest`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FollowUp_verifierId_fkey` FOREIGN KEY (`verifierId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ConditionNote` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `unitId` INT NOT NULL,
  `tenantId` INT NULL,
  `requestId` INT NULL,
  `note` VARCHAR(500) NOT NULL,
  `createdById` INT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `ConditionNote_unitId_idx`(`unitId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `ConditionNote_unitId_fkey` FOREIGN KEY (`unitId`) REFERENCES `Unit`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `MoveOut` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `unitId` INT NOT NULL,
  `tenantId` INT NOT NULL,
  `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `completedAt` DATETIME(3) NULL,
  `inspectionNotes` VARCHAR(1000) NULL,
  `deposit` INT NOT NULL DEFAULT 0,
  `fromDeposit` INT NOT NULL DEFAULT 0,
  `inspectionCharges` INT NOT NULL DEFAULT 0,
  `addedToRent` INT NOT NULL DEFAULT 0,
  `balance` INT NOT NULL DEFAULT 0,
  INDEX `MoveOut_unitId_idx`(`unitId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `MoveOut_unitId_fkey` FOREIGN KEY (`unitId`) REFERENCES `Unit`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `MoveOut_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `MoveOutCharge` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `moveOutId` INT NOT NULL,
  `amount` INT NOT NULL,
  `reason` VARCHAR(200) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `MoveOutCharge_moveOutId_idx`(`moveOutId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `MoveOutCharge_moveOutId_fkey` FOREIGN KEY (`moveOutId`) REFERENCES `MoveOut`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `PushSubscription` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `userId` INT NOT NULL,
  `endpoint` VARCHAR(500) NOT NULL,
  `p256dh` VARCHAR(200) NOT NULL,
  `auth` VARCHAR(100) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `PushSubscription_endpoint_key`(`endpoint`),
  INDEX `PushSubscription_userId_idx`(`userId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `PushSubscription_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `AppSetting` (
  `key` VARCHAR(50) NOT NULL,
  `value` TEXT NOT NULL,
  PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
