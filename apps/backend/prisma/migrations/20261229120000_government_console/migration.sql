-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "Role" ADD VALUE 'GOVERNMENT';
ALTER TYPE "Role" ADD VALUE 'DESK_OFFICER';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "deskFacilityId" TEXT,
ADD COLUMN     "govState" TEXT;

-- CreateTable
CREATE TABLE "RegistryPatient" (
    "id" TEXT NOT NULL,
    "patientNo" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sex" TEXT,
    "dateOfBirth" TIMESTAMP(3),
    "phone" TEXT,
    "phoneVerifiedAt" TIMESTAMP(3),
    "cardNumber" TEXT,
    "facePhoto" TEXT,
    "kschmaId" TEXT,
    "state" TEXT NOT NULL,
    "lga" TEXT,
    "userId" TEXT,
    "registeredAtId" TEXT NOT NULL,
    "registeredById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistryPatient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FacilityVisit" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "lga" TEXT,
    "deskOfficerId" TEXT NOT NULL,
    "verifiedBy" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "programme" TEXT,
    "kschmaCovered" BOOLEAN NOT NULL DEFAULT false,
    "diagnosis" TEXT,
    "drugs" JSONB,
    "cost" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacilityVisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FacilityResource" (
    "facilityId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "lga" TEXT,
    "staffTotal" INTEGER NOT NULL DEFAULT 0,
    "staffOnDuty" INTEGER NOT NULL DEFAULT 0,
    "doctors" INTEGER NOT NULL DEFAULT 0,
    "nurses" INTEGER NOT NULL DEFAULT 0,
    "bedsTotal" INTEGER NOT NULL DEFAULT 0,
    "bedsOccupied" INTEGER NOT NULL DEFAULT 0,
    "equipmentTotal" INTEGER NOT NULL DEFAULT 0,
    "equipmentWorking" INTEGER NOT NULL DEFAULT 0,
    "drugsOutOfStock" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FacilityResource_pkey" PRIMARY KEY ("facilityId")
);

-- CreateTable
CREATE TABLE "HealthBudgetLine" (
    "id" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'RECURRENT',
    "allocated" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "released" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "spent" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HealthBudgetLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RegistryPatient_patientNo_key" ON "RegistryPatient"("patientNo");

-- CreateIndex
CREATE UNIQUE INDEX "RegistryPatient_cardNumber_key" ON "RegistryPatient"("cardNumber");

-- CreateIndex
CREATE INDEX "RegistryPatient_phone_idx" ON "RegistryPatient"("phone");

-- CreateIndex
CREATE INDEX "RegistryPatient_state_createdAt_idx" ON "RegistryPatient"("state", "createdAt");

-- CreateIndex
CREATE INDEX "FacilityVisit_facilityId_createdAt_idx" ON "FacilityVisit"("facilityId", "createdAt");

-- CreateIndex
CREATE INDEX "FacilityVisit_state_createdAt_idx" ON "FacilityVisit"("state", "createdAt");

-- CreateIndex
CREATE INDEX "FacilityVisit_patientId_createdAt_idx" ON "FacilityVisit"("patientId", "createdAt");

-- CreateIndex
CREATE INDEX "FacilityResource_state_idx" ON "FacilityResource"("state");

-- CreateIndex
CREATE INDEX "HealthBudgetLine_state_year_idx" ON "HealthBudgetLine"("state", "year");

-- AddForeignKey
ALTER TABLE "FacilityVisit" ADD CONSTRAINT "FacilityVisit_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "RegistryPatient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

