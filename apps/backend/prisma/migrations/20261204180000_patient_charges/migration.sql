-- CreateTable
CREATE TABLE "PatientCharge" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OWED',
    "appliedToType" TEXT,
    "appliedToId" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PatientCharge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PatientCharge_userId_status_idx" ON "PatientCharge"("userId", "status");

-- CreateIndex
CREATE INDEX "PatientCharge_appliedToType_appliedToId_idx" ON "PatientCharge"("appliedToType", "appliedToId");

-- CreateIndex
CREATE UNIQUE INDEX "PatientCharge_sourceType_sourceId_key" ON "PatientCharge"("sourceType", "sourceId");

