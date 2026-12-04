-- AlterTable
ALTER TABLE "BankAccount" ADD COLUMN     "nameReview" TEXT,
ADD COLUMN     "nameReviewNote" TEXT,
ADD COLUMN     "nameReviewedAt" TIMESTAMP(3),
ADD COLUMN     "nameReviewedById" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "requestsPausedAt" TIMESTAMP(3);

