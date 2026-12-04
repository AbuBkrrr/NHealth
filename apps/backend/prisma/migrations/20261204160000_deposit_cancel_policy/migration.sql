-- AlterTable
ALTER TABLE "BookingDeposit" ADD COLUMN     "agreedAt" TIMESTAMP(3),
ADD COLUMN     "disputeNote" TEXT,
ADD COLUMN     "disputeStatus" TEXT,
ADD COLUMN     "feeKept" DECIMAL(12,2),
ADD COLUMN     "noShowAt" TIMESTAMP(3),
ADD COLUMN     "refundedAmount" DECIMAL(12,2);

