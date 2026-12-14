CREATE TYPE "NoteVisibility" AS ENUM ('PRIVATE');
ALTER TABLE "Couple" ADD COLUMN "notesVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Couple" ADD CONSTRAINT "Couple_notesVersion_nonnegative" CHECK ("notesVersion" >= 0);

CREATE TABLE "Note" (
    "id" UUID NOT NULL,
    "coupleId" UUID NOT NULL,
    "authorUserId" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "visibility" "NoteVisibility" NOT NULL DEFAULT 'PRIVATE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Note_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Note_version_positive" CHECK ("version" >= 1),
    CONSTRAINT "Note_content_bounded" CHECK (char_length("content") BETWEEN 1 AND 10000),
    CONSTRAINT "Note_coupleId_fkey" FOREIGN KEY ("coupleId") REFERENCES "Couple"("id") ON DELETE CASCADE,
    CONSTRAINT "Note_author_member" FOREIGN KEY ("coupleId", "authorUserId") REFERENCES "Membership"("coupleId", "userId") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "Note_id_coupleId_key" ON "Note"("id", "coupleId");
CREATE INDEX "Note_coupleId_createdAt_id_idx" ON "Note"("coupleId", "createdAt", "id");

CREATE TABLE "NoteShareRequest" (
    "noteId" UUID NOT NULL,
    "coupleId" UUID NOT NULL,
    "requesterUserId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NoteShareRequest_pkey" PRIMARY KEY ("noteId"),
    CONSTRAINT "NoteShareRequest_noteId_coupleId_fkey" FOREIGN KEY ("noteId", "coupleId") REFERENCES "Note"("id", "coupleId") ON DELETE CASCADE,
    CONSTRAINT "NoteShareRequest_requester_member" FOREIGN KEY ("coupleId", "requesterUserId") REFERENCES "Membership"("coupleId", "userId") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "NoteShareRequest_noteId_coupleId_key" ON "NoteShareRequest"("noteId", "coupleId");
CREATE FUNCTION enforce_note_share_request_partner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Note" WHERE id = NEW."noteId" AND "authorUserId" = NEW."requesterUserId") THEN
    RAISE EXCEPTION 'A share request requires the partner' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "NoteShareRequest_partner_only" BEFORE INSERT OR UPDATE ON "NoteShareRequest"
FOR EACH ROW EXECUTE FUNCTION enforce_note_share_request_partner();

-- No FK to Note: this content-free tombstone must survive content deletion.
CREATE TABLE "NoteCreationReceipt" (
    "authorUserId" UUID NOT NULL,
    "key" UUID NOT NULL,
    "noteId" UUID NOT NULL,
    "requestDigest" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NoteCreationReceipt_pkey" PRIMARY KEY ("authorUserId", "key"),
    CONSTRAINT "NoteCreationReceipt_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "NoteCreationReceipt_noteId_key" ON "NoteCreationReceipt"("noteId");
