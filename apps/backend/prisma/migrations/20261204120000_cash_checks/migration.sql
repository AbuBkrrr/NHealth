-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "autoConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "cashAskedAt" TIMESTAMP(3),
ADD COLUMN     "disputeNote" TEXT,
ADD COLUMN     "disputeStatus" TEXT,
ADD COLUMN     "noShowReportedAt" TIMESTAMP(3),
ADD COLUMN     "patientAnswer" TEXT,
ADD COLUMN     "patientAnsweredAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Payment_method_status_idx" ON "Payment"("method", "status");

