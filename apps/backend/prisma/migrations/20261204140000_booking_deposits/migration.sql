-- CreateTable
CREATE TABLE "BookingDeposit" (
    "id" TEXT NOT NULL,
    "payerId" TEXT NOT NULL,
    "payableType" TEXT NOT NULL,
    "payableId" TEXT NOT NULL,
    "providerUserId" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "platformPart" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "providerPart" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "gateway" TEXT,
    "internalRef" TEXT,
    "gatewayRef" TEXT,
    "plan" JSONB,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookingDeposit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BookingDeposit_internalRef_key" ON "BookingDeposit"("internalRef");

-- CreateIndex
CREATE INDEX "BookingDeposit_status_dueAt_idx" ON "BookingDeposit"("status", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "BookingDeposit_payableType_payableId_key" ON "BookingDeposit"("payableType", "payableId");

