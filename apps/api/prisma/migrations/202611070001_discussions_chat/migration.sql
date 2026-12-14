-- CreateEnum
CREATE TYPE "DiscussionState" AS ENUM ('OPEN', 'DELETING');

-- CreateEnum
CREATE TYPE "ChatMessageKind" AS ENUM ('TEXT', 'VOICE');

-- CreateEnum
CREATE TYPE "VoiceUploadState" AS ENUM ('UPLOADING', 'FINALIZING', 'ACCEPTED', 'ABORTED');

-- AlterTable
ALTER TABLE "Discussion" ADD COLUMN     "lastSequence" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "state" "DiscussionState" NOT NULL DEFAULT 'OPEN';

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" UUID NOT NULL,
    "coupleId" UUID NOT NULL,
    "discussionId" UUID NOT NULL,
    "authorUserId" UUID NOT NULL,
    "operationId" UUID NOT NULL,
    "kind" "ChatMessageKind" NOT NULL,
    "content" TEXT,
    "mediaAssetId" UUID,
    "sequence" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageCreationReceipt" (
    "authorUserId" UUID NOT NULL,
    "operationId" UUID NOT NULL,
    "messageId" UUID NOT NULL,
    "requestDigest" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageCreationReceipt_pkey" PRIMARY KEY ("authorUserId","operationId")
);

-- CreateTable
CREATE TABLE "VoiceUpload" (
    "id" UUID NOT NULL,
    "authorUserId" UUID NOT NULL,
    "operationId" UUID NOT NULL,
    "coupleId" UUID NOT NULL,
    "discussionId" UUID NOT NULL,
    "requestDigest" CHAR(64) NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "state" "VoiceUploadState" NOT NULL DEFAULT 'UPLOADING',
    "leaseId" UUID,
    "leaseUntil" TIMESTAMPTZ(3),
    "assembledKey" VARCHAR(512) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "VoiceUpload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaFragment" (
    "uploadId" UUID NOT NULL,
    "index" INTEGER NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "objectKey" VARCHAR(512) NOT NULL,
    "storedAt" TIMESTAMPTZ(3),

    CONSTRAINT "MediaFragment_pkey" PRIMARY KEY ("uploadId","index")
);

-- CreateTable
CREATE TABLE "MediaAsset" (
    "id" UUID NOT NULL,
    "authorUserId" UUID NOT NULL,
    "coupleId" UUID NOT NULL,
    "discussionId" UUID NOT NULL,
    "objectKey" VARCHAR(512) NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaPurge" (
    "objectKey" VARCHAR(512) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "MediaPurge_pkey" PRIMARY KEY ("objectKey")
);

-- CreateTable
CREATE TABLE "DiscussionOutbox" (
    "id" UUID NOT NULL,
    "coupleId" UUID NOT NULL,
    "discussionId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "DiscussionOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessage_mediaAssetId_key" ON "ChatMessage"("mediaAssetId");

-- CreateIndex
CREATE INDEX "ChatMessage_discussionId_coupleId_sequence_idx" ON "ChatMessage"("discussionId", "coupleId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessage_discussionId_sequence_key" ON "ChatMessage"("discussionId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessage_authorUserId_operationId_key" ON "ChatMessage"("authorUserId", "operationId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessage_mediaAssetId_discussionId_coupleId_key" ON "ChatMessage"("mediaAssetId", "discussionId", "coupleId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageCreationReceipt_messageId_key" ON "MessageCreationReceipt"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceUpload_assembledKey_key" ON "VoiceUpload"("assembledKey");

-- CreateIndex
CREATE INDEX "VoiceUpload_state_expiresAt_idx" ON "VoiceUpload"("state", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceUpload_authorUserId_operationId_key" ON "VoiceUpload"("authorUserId", "operationId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaFragment_objectKey_key" ON "MediaFragment"("objectKey");

-- CreateIndex
CREATE UNIQUE INDEX "MediaAsset_objectKey_key" ON "MediaAsset"("objectKey");

-- CreateIndex
CREATE UNIQUE INDEX "MediaAsset_id_discussionId_coupleId_key" ON "MediaAsset"("id", "discussionId", "coupleId");

-- CreateIndex
CREATE INDEX "MediaPurge_availableAt_idx" ON "MediaPurge"("availableAt");

-- CreateIndex
CREATE INDEX "DiscussionOutbox_completedAt_availableAt_idx" ON "DiscussionOutbox"("completedAt", "availableAt");

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_discussionId_coupleId_fkey" FOREIGN KEY ("discussionId", "coupleId") REFERENCES "Discussion"("id", "coupleId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_mediaAssetId_discussionId_coupleId_fkey" FOREIGN KEY ("mediaAssetId", "discussionId", "coupleId") REFERENCES "MediaAsset"("id", "discussionId", "coupleId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageCreationReceipt" ADD CONSTRAINT "MessageCreationReceipt_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceUpload" ADD CONSTRAINT "VoiceUpload_discussionId_coupleId_fkey" FOREIGN KEY ("discussionId", "coupleId") REFERENCES "Discussion"("id", "coupleId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaFragment" ADD CONSTRAINT "MediaFragment_uploadId_fkey" FOREIGN KEY ("uploadId") REFERENCES "VoiceUpload"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_discussionId_coupleId_fkey" FOREIGN KEY ("discussionId", "coupleId") REFERENCES "Discussion"("id", "coupleId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscussionOutbox" ADD CONSTRAINT "DiscussionOutbox_discussionId_coupleId_fkey" FOREIGN KEY ("discussionId", "coupleId") REFERENCES "Discussion"("id", "coupleId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Discussion" ADD CONSTRAINT "Discussion_sequence_nonnegative" CHECK ("lastSequence" >= 0);
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_payload_valid" CHECK (
  "sequence" > 0 AND (("kind" = 'TEXT' AND "mediaAssetId" IS NULL AND "content" IS NOT NULL
    AND length("content") BETWEEN 1 AND 10000 AND "content" ~ '[^[:space:]]')
    OR ("kind" = 'VOICE' AND "content" IS NULL AND "mediaAssetId" IS NOT NULL)));
ALTER TABLE "VoiceUpload" ADD CONSTRAINT "VoiceUpload_metadata_valid" CHECK (
  "byteSize" BETWEEN 1 AND 5242880 AND "durationMs" BETWEEN 1 AND 900000 AND "sha256" ~ '^[0-9a-f]{64}$'
  AND "requestDigest" ~ '^[0-9a-f]{64}$');
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_metadata_valid" CHECK (
  "byteSize" BETWEEN 1 AND 5242880 AND "durationMs" BETWEEN 1 AND 900000 AND "sha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "MediaFragment" ADD CONSTRAINT "MediaFragment_metadata_valid" CHECK (
  "index" BETWEEN 0 AND 19 AND "byteSize" BETWEEN 1 AND 262144 AND "sha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "MessageCreationReceipt" ADD CONSTRAINT "MessageCreationReceipt_digest_valid" CHECK ("requestDigest" ~ '^[0-9a-f]{64}$');

-- Content-free cleanup is persisted before cascades discard the owning rows.
-- It must survive future separation/closure even if S3 is temporarily down.
CREATE FUNCTION "enqueue_deleted_media"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "MediaPurge" ("objectKey") VALUES (OLD."objectKey") ON CONFLICT DO NOTHING;
  RETURN OLD;
END;
$$;
CREATE TRIGGER "MediaFragment_cleanup" BEFORE DELETE ON "MediaFragment"
FOR EACH ROW EXECUTE FUNCTION "enqueue_deleted_media"();
CREATE TRIGGER "MediaAsset_cleanup" BEFORE DELETE ON "MediaAsset"
FOR EACH ROW EXECUTE FUNCTION "enqueue_deleted_media"();
CREATE FUNCTION "enqueue_deleted_upload"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "MediaAsset" WHERE "objectKey" = OLD."assembledKey") THEN
    INSERT INTO "MediaPurge" ("objectKey") VALUES (OLD."assembledKey") ON CONFLICT DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER "VoiceUpload_cleanup" BEFORE DELETE ON "VoiceUpload"
FOR EACH ROW EXECUTE FUNCTION "enqueue_deleted_upload"();
