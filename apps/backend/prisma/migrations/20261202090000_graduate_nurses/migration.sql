-- Fresh nursing graduates awaiting their NMCN licence: non-clinical health support only, verified on CV + certificate
ALTER TABLE "NurseProfile" ADD COLUMN "tier" TEXT NOT NULL DEFAULT 'LICENSED';
ALTER TABLE "NurseProfile" ADD COLUMN "school" TEXT;
ALTER TABLE "NurseProfile" ADD COLUMN "graduationYear" INTEGER;
