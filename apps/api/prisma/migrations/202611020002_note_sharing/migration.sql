ALTER TYPE "NoteVisibility" ADD VALUE 'SCHEDULED';
ALTER TYPE "NoteVisibility" ADD VALUE 'SHARED';
ALTER TABLE "NoteShareRequest" ADD COLUMN "resolvedAt" TIMESTAMPTZ(3);
CREATE TYPE "NoteOutboxKind" AS ENUM ('CHANGE', 'REVEAL');
ALTER TABLE "Note"
  ADD COLUMN "revealAt" TIMESTAMPTZ(3),
  ADD COLUMN "sharedAt" TIMESTAMPTZ(3),
  ADD COLUMN "sharingKey" UUID,
  ADD COLUMN "sharingRequestDigest" CHAR(64),
  ADD COLUMN "scheduledLocalDateTime" VARCHAR(16),
  ADD COLUMN "scheduledTimeZone" VARCHAR(100),
  ADD COLUMN "scheduledOffsetMinutes" INTEGER;
ALTER TABLE "Note" ADD CONSTRAINT "Note_timeline_valid" CHECK (
  ("visibility"::text = 'PRIVATE' AND "revealAt" IS NULL AND "sharedAt" IS NULL
    AND "scheduledLocalDateTime" IS NULL AND "scheduledTimeZone" IS NULL AND "scheduledOffsetMinutes" IS NULL)
  OR ("visibility"::text = 'SCHEDULED' AND "revealAt" IS NOT NULL AND "sharedAt" IS NULL
    AND "scheduledLocalDateTime" IS NOT NULL AND "scheduledTimeZone" IS NOT NULL AND "scheduledOffsetMinutes" IS NOT NULL AND "scheduledOffsetMinutes" BETWEEN -1439 AND 1439)
  OR ("visibility"::text = 'SHARED' AND "revealAt" IS NOT NULL AND "sharedAt" IS NOT NULL AND "sharedAt" = "revealAt")
);
ALTER TABLE "Note" ADD CONSTRAINT "Note_sharing_receipt_valid" CHECK (
  ("visibility"::text = 'PRIVATE' AND "sharingKey" IS NULL AND "sharingRequestDigest" IS NULL)
  OR ("visibility"::text <> 'PRIVATE' AND "sharingKey" IS NOT NULL AND "sharingRequestDigest" IS NOT NULL)
);
CREATE UNIQUE INDEX "Note_authorUserId_sharingKey_key" ON "Note" ("authorUserId", "sharingKey");
CREATE INDEX "Note_visibility_revealAt_idx" ON "Note" ("visibility", "revealAt");
CREATE FUNCTION enforce_note_share_immutability() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."visibility"::text <> 'PRIVATE' AND (
    NEW."content" IS DISTINCT FROM OLD."content" OR NEW."version" <> OLD."version"
    OR NEW."revealAt" IS DISTINCT FROM OLD."revealAt"
    OR NEW."scheduledLocalDateTime" IS DISTINCT FROM OLD."scheduledLocalDateTime"
    OR NEW."scheduledTimeZone" IS DISTINCT FROM OLD."scheduledTimeZone"
    OR NEW."scheduledOffsetMinutes" IS DISTINCT FROM OLD."scheduledOffsetMinutes"
    OR NEW."sharingKey" IS DISTINCT FROM OLD."sharingKey"
    OR NEW."sharingRequestDigest" IS DISTINCT FROM OLD."sharingRequestDigest"
    OR NEW."visibility"::text = 'PRIVATE'
    OR (OLD."visibility"::text = 'SHARED' AND NEW."visibility"::text <> 'SHARED')
  ) THEN RAISE EXCEPTION 'Shared or scheduled note is immutable' USING ERRCODE = '23514'; END IF;
  IF NEW."coupleId" <> OLD."coupleId" OR NEW."authorUserId" <> OLD."authorUserId" THEN
    RAISE EXCEPTION 'Note ownership is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Note_share_immutability" BEFORE UPDATE ON "Note"
FOR EACH ROW EXECUTE FUNCTION enforce_note_share_immutability();

CREATE TABLE "Discussion" (
  "id" UUID NOT NULL PRIMARY KEY,
  "noteId" UUID NOT NULL,
  "coupleId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "openedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Discussion_noteId_coupleId_fkey" FOREIGN KEY ("noteId", "coupleId") REFERENCES "Note" ("id", "coupleId") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "Discussion_noteId_key" ON "Discussion" ("noteId");
CREATE UNIQUE INDEX "Discussion_noteId_coupleId_key" ON "Discussion" ("noteId", "coupleId");
CREATE UNIQUE INDEX "Discussion_id_coupleId_key" ON "Discussion" ("id", "coupleId");

CREATE TABLE "NoteOutbox" (
  "id" UUID NOT NULL PRIMARY KEY,
  "noteId" UUID NOT NULL,
  "coupleId" UUID NOT NULL,
  "discussionId" UUID,
  "kind" "NoteOutboxKind" NOT NULL,
  "dueAt" TIMESTAMPTZ(3) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMPTZ(3),
  "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "leaseId" UUID,
  "leaseUntil" TIMESTAMPTZ(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "NoteOutbox_noteId_coupleId_fkey" FOREIGN KEY ("noteId", "coupleId") REFERENCES "Note" ("id", "coupleId") ON DELETE CASCADE,
  CONSTRAINT "NoteOutbox_discussionId_fkey" FOREIGN KEY ("discussionId") REFERENCES "Discussion" ("id") ON DELETE CASCADE,
  CONSTRAINT "NoteOutbox_attempts_nonnegative" CHECK ("attempts" >= 0),
  CONSTRAINT "NoteOutbox_reveal_discussion" CHECK ("kind"::text <> 'REVEAL' OR "discussionId" IS NOT NULL)
);
CREATE INDEX "NoteOutbox_completedAt_availableAt_idx" ON "NoteOutbox" ("completedAt", "availableAt");
CREATE INDEX "NoteOutbox_completedAt_dueAt_idx" ON "NoteOutbox" ("completedAt", "dueAt");
