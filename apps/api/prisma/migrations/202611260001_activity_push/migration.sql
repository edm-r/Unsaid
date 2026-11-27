ALTER TABLE "User" ADD COLUMN "activityVersion" INTEGER NOT NULL DEFAULT 0 CHECK ("activityVersion" >= 0),
 ADD COLUMN "pushEnabled" BOOLEAN NOT NULL DEFAULT FALSE,
 ADD COLUMN "pushVersion" INTEGER NOT NULL DEFAULT 0 CHECK ("pushVersion" >= 0);
CREATE TYPE "ActivityKind" AS ENUM ('INVITATION_ACCEPTED','NOTE_DEPOSITED','SHARE_REQUESTED','NOTE_REVEALED','MESSAGE_RECEIVED','CLOSURE_REQUESTED','COUPLE_ENDED');
CREATE TYPE "PushPermission" AS ENUM ('GRANTED','DENIED','UNDETERMINED');
CREATE TYPE "PushDeliveryState" AS ENUM ('PENDING','SUBMITTING','EXPO_ACCEPTED','PROVIDER_ACCEPTED','UNKNOWN','FAILED','CANCELLED');
CREATE TABLE "Activity" (
 "id" UUID PRIMARY KEY, "recipientUserId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
 "kind" "ActivityKind" NOT NULL, "sourceKey" VARCHAR(180) NOT NULL,
 "coupleId" UUID REFERENCES "Couple"("id") ON DELETE CASCADE,
 "noteId" UUID REFERENCES "Note"("id") ON DELETE CASCADE,
 "discussionId" UUID REFERENCES "Discussion"("id") ON DELETE CASCADE,
 "accountEpoch" INTEGER, "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "readAt" TIMESTAMPTZ(3),
 UNIQUE ("recipientUserId","sourceKey"),
 CHECK (("kind" = 'COUPLE_ENDED' AND "coupleId" IS NULL AND "noteId" IS NULL AND "discussionId" IS NULL AND "accountEpoch" IS NOT NULL AND "accountEpoch" >= 1)
 OR ("kind" <> 'COUPLE_ENDED' AND "coupleId" IS NOT NULL AND "accountEpoch" IS NULL)),
 CHECK ("kind" IN ('INVITATION_ACCEPTED','COUPLE_ENDED') OR "noteId" IS NOT NULL),
 CHECK ("kind" NOT IN ('NOTE_REVEALED','MESSAGE_RECEIVED','CLOSURE_REQUESTED') OR "discussionId" IS NOT NULL)
);
CREATE INDEX "Activity_recipientUserId_createdAt_id_idx" ON "Activity"("recipientUserId","createdAt","id");
CREATE INDEX "Activity_coupleId_idx" ON "Activity"("coupleId");
CREATE INDEX "Activity_noteId_idx" ON "Activity"("noteId");
CREATE INDEX "Activity_discussionId_idx" ON "Activity"("discussionId");
CREATE TABLE "PushDevice" (
 "id" UUID PRIMARY KEY, "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
 "sessionId" UUID NOT NULL REFERENCES "Session"("id") ON DELETE CASCADE,
 "platform" VARCHAR(7) NOT NULL CHECK ("platform" IN ('ios','android')), "permission" "PushPermission" NOT NULL,
 "tokenDigest" CHAR(64) UNIQUE, "tokenEnvelope" TEXT, "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0),
 "revokedAt" TIMESTAMPTZ(3), "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMPTZ(3) NOT NULL,
 CHECK (("tokenDigest" IS NULL) = ("tokenEnvelope" IS NULL)),
 CHECK ("tokenDigest" IS NULL OR "tokenDigest" ~ '^[a-f0-9]{64}$'),
 CHECK ("permission" = 'GRANTED' OR "tokenDigest" IS NULL)
);
CREATE INDEX "PushDevice_sessionId_idx" ON "PushDevice"("sessionId");
CREATE INDEX "PushDevice_userId_idx" ON "PushDevice"("userId");
CREATE TABLE "PushDelivery" (
 "id" UUID PRIMARY KEY, "activityId" UUID NOT NULL REFERENCES "Activity"("id") ON DELETE CASCADE,
 "deviceId" UUID NOT NULL REFERENCES "PushDevice"("id") ON DELETE CASCADE,
 "deviceVersion" INTEGER NOT NULL CHECK ("deviceVersion" > 0), "preferenceVersion" INTEGER NOT NULL CHECK ("preferenceVersion" >= 0),
 "state" "PushDeliveryState" NOT NULL DEFAULT 'PENDING', "ticketId" VARCHAR(100), "errorCode" VARCHAR(64),
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" >= 0), "receiptAttempts" INTEGER NOT NULL DEFAULT 0 CHECK ("receiptAttempts" >= 0),
 "leaseId" UUID, "leaseUntil" TIMESTAMPTZ(3), UNIQUE ("activityId","deviceId","deviceVersion"),
 CHECK (("leaseId" IS NULL) = ("leaseUntil" IS NULL))
);
CREATE INDEX "PushDelivery_state_availableAt_idx" ON "PushDelivery"("state","availableAt");
