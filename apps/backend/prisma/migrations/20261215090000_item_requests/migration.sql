-- CreateTable
CREATE TABLE "ItemRequest" (
    "id" TEXT NOT NULL,
    "patientUserId" TEXT NOT NULL,
    "providerUserId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "quantity" INTEGER,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reply" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),

    CONSTRAINT "ItemRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ItemRequest_providerUserId_status_idx" ON "ItemRequest"("providerUserId", "status");

-- CreateIndex
CREATE INDEX "ItemRequest_patientUserId_createdAt_idx" ON "ItemRequest"("patientUserId", "createdAt");
