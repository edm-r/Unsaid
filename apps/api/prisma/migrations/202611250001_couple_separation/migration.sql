ALTER TABLE "User"
  ADD COLUMN "invitationEpoch" INTEGER NOT NULL DEFAULT 0 CHECK ("invitationEpoch" >= 0),
  ADD COLUMN "separatedCoupleId" UUID,
  ADD COLUMN "separatedAt" TIMESTAMPTZ(3),
  ADD CONSTRAINT "User_separation_pair" CHECK (("separatedCoupleId" IS NULL) = ("separatedAt" IS NULL));
ALTER TABLE "Invitation" ADD COLUMN "epoch" INTEGER NOT NULL DEFAULT 0 CHECK ("epoch" >= 0);
-- Legacy invitation history may contain multiple rows per owner at epoch zero.
-- Positive epochs are created exactly once and survive consumption/revocation.
CREATE UNIQUE INDEX "Invitation_owner_positive_epoch" ON "Invitation"("ownerId", "epoch") WHERE "epoch" > 0;

CREATE TABLE "CoupleSeparation" (
  "coupleId" UUID NOT NULL PRIMARY KEY,
  "memberAId" UUID NOT NULL,
  "memberBId" UUID NOT NULL,
  "endedByUserId" UUID NOT NULL,
  "operationId" UUID NOT NULL,
  "requestDigest" CHAR(64) NOT NULL CHECK ("requestDigest" ~ '^[0-9a-f]{64}$'),
  "consentVersion" INTEGER NOT NULL CHECK ("consentVersion" = 1),
  "memberAFromEpoch" INTEGER NOT NULL CHECK ("memberAFromEpoch" >= 0),
  "memberAToEpoch" INTEGER NOT NULL,
  "memberAMinimumUserVersion" INTEGER NOT NULL CHECK ("memberAMinimumUserVersion" > 0),
  "memberBFromEpoch" INTEGER NOT NULL CHECK ("memberBFromEpoch" >= 0),
  "memberBToEpoch" INTEGER NOT NULL,
  "memberBMinimumUserVersion" INTEGER NOT NULL CHECK ("memberBMinimumUserVersion" > 0),
  "endedAt" TIMESTAMPTZ(3) NOT NULL,
  "ledgerRecordedAt" TIMESTAMPTZ(3) NOT NULL,
  "purgedAt" TIMESTAMPTZ(3),
  "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" >= 0),
  CONSTRAINT "CoupleSeparation_valid" CHECK (
    "memberAId" < "memberBId" AND "endedByUserId" IN ("memberAId", "memberBId")
    AND "memberAToEpoch" = "memberAFromEpoch" + 1 AND "memberBToEpoch" = "memberBFromEpoch" + 1
  )
);
CREATE INDEX "CoupleSeparation_purgedAt_availableAt_idx" ON "CoupleSeparation"("purgedAt", "availableAt");
CREATE TABLE "CoupleSeparationReceipt" (
  "authorUserId" UUID NOT NULL,
  "operationId" UUID NOT NULL,
  "coupleId" UUID NOT NULL,
  "requestDigest" CHAR(64) NOT NULL CHECK ("requestDigest" ~ '^[0-9a-f]{64}$'),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("authorUserId", "operationId")
);
CREATE TABLE "CoupleLifecycleOutbox" (
  "coupleId" UUID NOT NULL PRIMARY KEY,
  "memberAId" UUID NOT NULL,
  "memberBId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMPTZ(3),
  "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" >= 0),
  CHECK ("memberAId" < "memberBId")
);
CREATE INDEX "CoupleLifecycleOutbox_completedAt_availableAt_idx" ON "CoupleLifecycleOutbox"("completedAt", "availableAt");
