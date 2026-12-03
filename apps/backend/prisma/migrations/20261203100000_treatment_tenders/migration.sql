-- AlterTable
ALTER TABLE "DonationCampaign" ADD COLUMN     "awardedBidId" TEXT,
ADD COLUMN     "biddingEndsAt" TIMESTAMP(3),
ADD COLUMN     "condition" TEXT,
ADD COLUMN     "specialty" TEXT,
ADD COLUMN     "tender" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "votingEndsAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "CaseBid" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "bidderId" TEXT NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL,
    "successRate" INTEGER,
    "casesDone" INTEGER,
    "yearsExperience" INTEGER NOT NULL DEFAULT 0,
    "plan" TEXT NOT NULL,
    "timeline" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CaseBid_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CaseVote" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "bidId" TEXT NOT NULL,
    "voterId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CaseVote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CaseNote" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CaseNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FundDisbursement" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "caseId" TEXT,
    "amount" DECIMAL(65,30) NOT NULL,
    "payee" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "reference" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FundDisbursement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DonationAllocation" (
    "id" TEXT NOT NULL,
    "donationId" TEXT NOT NULL,
    "disbursementId" TEXT NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL,

    CONSTRAINT "DonationAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CaseBid_campaignId_bidderId_key" ON "CaseBid"("campaignId", "bidderId");

-- CreateIndex
CREATE UNIQUE INDEX "CaseVote_campaignId_voterId_key" ON "CaseVote"("campaignId", "voterId");

-- CreateIndex
CREATE INDEX "CaseNote_campaignId_createdAt_idx" ON "CaseNote"("campaignId", "createdAt");

-- CreateIndex
CREATE INDEX "FundDisbursement_campaignId_createdAt_idx" ON "FundDisbursement"("campaignId", "createdAt");

-- CreateIndex
CREATE INDEX "DonationAllocation_donationId_idx" ON "DonationAllocation"("donationId");

-- CreateIndex
CREATE INDEX "DonationAllocation_disbursementId_idx" ON "DonationAllocation"("disbursementId");

-- AddForeignKey
ALTER TABLE "CaseBid" ADD CONSTRAINT "CaseBid_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "DonationCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaseVote" ADD CONSTRAINT "CaseVote_bidId_fkey" FOREIGN KEY ("bidId") REFERENCES "CaseBid"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaseNote" ADD CONSTRAINT "CaseNote_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "DonationCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FundDisbursement" ADD CONSTRAINT "FundDisbursement_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "DonationCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DonationAllocation" ADD CONSTRAINT "DonationAllocation_donationId_fkey" FOREIGN KEY ("donationId") REFERENCES "Donation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DonationAllocation" ADD CONSTRAINT "DonationAllocation_disbursementId_fkey" FOREIGN KEY ("disbursementId") REFERENCES "FundDisbursement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

