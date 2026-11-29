-- Pharmacies accept the Service Level Agreement with AI Brains Ventures Ltd (N-Health): date and version
ALTER TABLE "User" ADD COLUMN "pharmacySlaAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "pharmacySlaVersion" TEXT;
