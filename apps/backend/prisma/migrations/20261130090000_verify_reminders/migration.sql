-- Reminders to verify the email address: how many were sent and when the last one went
ALTER TABLE "User" ADD COLUMN "verifyRemindersSent" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN "verifyRemindedAt" TIMESTAMP(3);
