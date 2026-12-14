-- CreateTable
CREATE TABLE "RecordShareRequest" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "patientUserId" TEXT NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "fields" JSONB,
    "shared" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),

    CONSTRAINT "RecordShareRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecordShareRequest_patientUserId_status_idx" ON "RecordShareRequest"("patientUserId", "status");

-- CreateIndex
CREATE INDEX "RecordShareRequest_providerId_createdAt_idx" ON "RecordShareRequest"("providerId", "createdAt");

-- AddForeignKey
ALTER TABLE "RecordShareRequest" ADD CONSTRAINT "RecordShareRequest_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordShareRequest" ADD CONSTRAINT "RecordShareRequest_patientUserId_fkey" FOREIGN KEY ("patientUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

