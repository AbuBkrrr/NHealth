-- Existing accounts that never confirmed their email must now confirm it too (admins excluded).
UPDATE "User" SET "emailVerifyRequired" = true WHERE "emailVerifiedAt" IS NULL AND "role" <> 'ADMIN' AND "deletedAt" IS NULL;
