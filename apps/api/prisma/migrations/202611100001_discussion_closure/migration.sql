CREATE TABLE "DiscussionClosure" (
  "discussionId" UUID NOT NULL PRIMARY KEY,
  "noteId" UUID NOT NULL UNIQUE,
  "coupleId" UUID NOT NULL,
  "consentVersion" INTEGER NOT NULL,
  "proposerUserId" UUID,
  "consentingUserId" UUID,
  "requestedAt" TIMESTAMPTZ(3) NOT NULL,
  "deletedAt" TIMESTAMPTZ(3),
  "ledgerRecordedAt" TIMESTAMPTZ(3),
  "purgedAt" TIMESTAMPTZ(3),
  "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "DiscussionClosure_valid" CHECK (
    "consentVersion" = 1 AND "attempts" >= 0
    AND (("proposerUserId" IS NOT NULL AND "consentingUserId" IS NULL
        AND "deletedAt" IS NULL AND "ledgerRecordedAt" IS NULL AND "purgedAt" IS NULL)
      OR ("proposerUserId" IS NOT NULL AND "consentingUserId" IS NOT NULL
        AND "consentingUserId" <> "proposerUserId" AND "deletedAt" IS NOT NULL
        AND "ledgerRecordedAt" IS NOT NULL AND "purgedAt" IS NULL)
      OR ("proposerUserId" IS NULL AND "consentingUserId" IS NULL
        AND "deletedAt" IS NOT NULL AND "ledgerRecordedAt" IS NOT NULL AND "purgedAt" IS NOT NULL))
  )
);
CREATE INDEX "DiscussionClosure_deletedAt_purgedAt_availableAt_idx" ON "DiscussionClosure"("deletedAt", "purgedAt", "availableAt");
CREATE INDEX "DiscussionClosure_coupleId_idx" ON "DiscussionClosure"("coupleId");

CREATE TABLE "ClosureConfirmationReceipt" (
  "authorUserId" UUID NOT NULL,
  "operationId" UUID NOT NULL,
  "coupleId" UUID NOT NULL,
  "discussionId" UUID NOT NULL,
  "requestDigest" CHAR(64) NOT NULL CHECK ("requestDigest" ~ '^[0-9a-f]{64}$'),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("authorUserId", "operationId")
);
CREATE TABLE "DiscussionLifecycleOutbox" (
  "id" UUID NOT NULL PRIMARY KEY,
  "coupleId" UUID NOT NULL,
  "discussionId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMPTZ(3),
  "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" >= 0)
);
CREATE INDEX "DiscussionLifecycleOutbox_completedAt_availableAt_idx" ON "DiscussionLifecycleOutbox"("completedAt", "availableAt");
