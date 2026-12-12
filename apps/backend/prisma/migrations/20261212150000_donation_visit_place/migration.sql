-- Donation visits remember the place (phone, address, position) and whether the reminder went out.
ALTER TABLE "DonorPledge" ADD COLUMN "facilityId" TEXT;
ALTER TABLE "DonorPledge" ADD COLUMN "centerPhone" TEXT;
ALTER TABLE "DonorPledge" ADD COLUMN "centerAddress" TEXT;
ALTER TABLE "DonorPledge" ADD COLUMN "centerLat" DOUBLE PRECISION;
ALTER TABLE "DonorPledge" ADD COLUMN "centerLng" DOUBLE PRECISION;
ALTER TABLE "DonorPledge" ADD COLUMN "reminderSentAt" TIMESTAMP(3);
CREATE INDEX "DonorPledge_facilityId_idx" ON "DonorPledge"("facilityId");
