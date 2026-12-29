-- AlterTable
ALTER TABLE "AmbulanceProfile" ADD COLUMN     "baseFacilityId" TEXT,
ADD COLUMN     "baseInstitutionId" TEXT,
ADD COLUMN     "baseTaggedAt" TIMESTAMP(3),
ADD COLUMN     "baseTaggedById" TEXT,
ADD COLUMN     "lga" TEXT,
ADD COLUMN     "state" TEXT,
ADD COLUMN     "ward" TEXT;

-- CreateIndex
CREATE INDEX "AmbulanceProfile_state_lga_idx" ON "AmbulanceProfile"("state", "lga");

