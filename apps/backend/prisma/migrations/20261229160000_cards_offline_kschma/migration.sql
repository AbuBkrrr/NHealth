-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'KSCHMA';

-- AlterTable
ALTER TABLE "FacilityVisit" ADD COLUMN     "claimNote" TEXT,
ADD COLUMN     "claimReviewedAt" TIMESTAMP(3),
ADD COLUMN     "claimReviewedById" TEXT,
ADD COLUMN     "claimStatus" TEXT,
ADD COLUMN     "clientRef" TEXT,
ADD COLUMN     "faceMatch" TEXT,
ADD COLUMN     "faceScore" DOUBLE PRECISION,
ADD COLUMN     "recordedOffline" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "RegistryPatient" ADD COLUMN     "cardFacilityId" TEXT,
ADD COLUMN     "cardIssuedAt" TIMESTAMP(3),
ADD COLUMN     "clientRef" TEXT;

-- CreateTable
CREATE TABLE "FacilityCardDesign" (
    "facilityId" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#0B6E4F',
    "accent" TEXT NOT NULL DEFAULT '#F2C14E',
    "tagline" TEXT,
    "logoUrl" TEXT,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FacilityCardDesign_pkey" PRIMARY KEY ("facilityId")
);

-- CreateIndex
CREATE UNIQUE INDEX "FacilityVisit_clientRef_key" ON "FacilityVisit"("clientRef");

-- CreateIndex
CREATE INDEX "FacilityVisit_state_kschmaCovered_claimStatus_idx" ON "FacilityVisit"("state", "kschmaCovered", "claimStatus");

-- CreateIndex
CREATE UNIQUE INDEX "RegistryPatient_clientRef_key" ON "RegistryPatient"("clientRef");


-- Existing KSCHMA-covered visits start as claims waiting for review
UPDATE "FacilityVisit" SET "claimStatus" = 'PENDING' WHERE "kschmaCovered" = true AND "claimStatus" IS NULL;
