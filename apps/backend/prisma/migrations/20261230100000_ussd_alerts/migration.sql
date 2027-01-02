-- CreateTable
CREATE TABLE "UssdAlert" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "lga" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "notified" INTEGER NOT NULL DEFAULT 0,
    "ambulanceId" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UssdAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UssdAlert_sessionId_key" ON "UssdAlert"("sessionId");

-- CreateIndex
CREATE INDEX "UssdAlert_state_lga_status_idx" ON "UssdAlert"("state", "lga", "status");

-- CreateIndex
CREATE INDEX "UssdAlert_phone_createdAt_idx" ON "UssdAlert"("phone", "createdAt");

