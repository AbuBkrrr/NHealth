-- AlterTable
ALTER TABLE "MarketingLead" ADD COLUMN     "source" TEXT;

-- CreateIndex
CREATE INDEX "MarketingLead_source_idx" ON "MarketingLead"("source");

