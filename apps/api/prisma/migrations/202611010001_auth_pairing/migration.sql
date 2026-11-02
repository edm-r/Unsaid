-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "MailDelivery" AS ENUM ('QUEUED', 'ACCEPTED', 'FAILED', 'CLOSED');

-- CreateEnum
CREATE TYPE "CoupleStatus" AS ENUM ('PENDING_NICKNAMES', 'ACTIVE', 'ENDED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailAuthState" (
    "email" VARCHAR(254) NOT NULL,
    "currentChallengeId" UUID,
    "resendAvailableAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "EmailAuthState_pkey" PRIMARY KEY ("email")
);

-- CreateTable
CREATE TABLE "OtpChallenge" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "codeDigest" CHAR(64) NOT NULL,
    "deliveryEnvelope" TEXT,
    "delivery" "MailDelivery" NOT NULL DEFAULT 'QUEUED',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "resendAvailableAt" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumedAt" TIMESTAMPTZ(3),
    "invalidatedAt" TIMESTAMPTZ(3),
    "mailAcceptedAt" TIMESTAMPTZ(3),

    CONSTRAINT "OtpChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailOutbox" (
    "id" UUID NOT NULL,
    "challengeId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMPTZ(3),
    "leaseId" UUID,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "MailOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessToken" (
    "digest" CHAR(64) NOT NULL,
    "sessionId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AccessToken_pkey" PRIMARY KEY ("digest")
);

-- CreateTable
CREATE TABLE "RefreshToken" (
    "digest" CHAR(64) NOT NULL,
    "sessionId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "consumedAt" TIMESTAMPTZ(3),
    "replayKey" UUID,
    "replayEnvelope" TEXT,
    "replayExpiresAt" TIMESTAMPTZ(3),

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("digest")
);

-- CreateTable
CREATE TABLE "IdempotencyRecord" (
    "scope" VARCHAR(160) NOT NULL,
    "key" UUID NOT NULL,
    "requestDigest" CHAR(64) NOT NULL,
    "responseEnvelope" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("scope","key")
);

-- CreateTable
CREATE TABLE "Invitation" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "codeDigest" CHAR(64) NOT NULL,
    "codeEnvelope" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumedAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),
    "coupleId" UUID,

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Couple" (
    "id" UUID NOT NULL,
    "status" "CoupleStatus" NOT NULL DEFAULT 'PENDING_NICKNAMES',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Couple_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Membership" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "coupleId" UUID NOT NULL,
    "endedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NicknameAssignment" (
    "coupleId" UUID NOT NULL,
    "authorUserId" UUID NOT NULL,
    "targetUserId" UUID NOT NULL,
    "value" VARCHAR(240) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "NicknameAssignment_pkey" PRIMARY KEY ("coupleId","authorUserId")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "OtpChallenge_email_createdAt_idx" ON "OtpChallenge"("email", "createdAt");

-- CreateIndex
CREATE INDEX "OtpChallenge_expiresAt_idx" ON "OtpChallenge"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "MailOutbox_challengeId_key" ON "MailOutbox"("challengeId");

-- CreateIndex
CREATE INDEX "MailOutbox_completedAt_availableAt_idx" ON "MailOutbox"("completedAt", "availableAt");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "AccessToken_sessionId_idx" ON "AccessToken"("sessionId");

-- CreateIndex
CREATE INDEX "AccessToken_expiresAt_idx" ON "AccessToken"("expiresAt");

-- CreateIndex
CREATE INDEX "RefreshToken_sessionId_idx" ON "RefreshToken"("sessionId");

-- CreateIndex
CREATE INDEX "IdempotencyRecord_expiresAt_idx" ON "IdempotencyRecord"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_codeDigest_key" ON "Invitation"("codeDigest");

-- CreateIndex
CREATE INDEX "Invitation_ownerId_idx" ON "Invitation"("ownerId");

-- CreateIndex
CREATE INDEX "Membership_userId_idx" ON "Membership"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_coupleId_userId_key" ON "Membership"("coupleId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "NicknameAssignment_coupleId_targetUserId_key" ON "NicknameAssignment"("coupleId", "targetUserId");

-- AddForeignKey
ALTER TABLE "MailOutbox" ADD CONSTRAINT "MailOutbox_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "OtpChallenge"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessToken" ADD CONSTRAINT "AccessToken_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_coupleId_fkey" FOREIGN KEY ("coupleId") REFERENCES "Couple"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NicknameAssignment" ADD CONSTRAINT "NicknameAssignment_coupleId_fkey" FOREIGN KEY ("coupleId") REFERENCES "Couple"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Each person has at most one current invitation and one current relationship.
CREATE UNIQUE INDEX "Invitation_one_current_owner" ON "Invitation"("ownerId") WHERE "consumedAt" IS NULL AND "revokedAt" IS NULL;
CREATE UNIQUE INDEX "Membership_one_current_user" ON "Membership"("userId") WHERE "endedAt" IS NULL;
ALTER TABLE "OtpChallenge" ADD CONSTRAINT "OtpChallenge_attempts_nonnegative" CHECK ("attempts" >= 0);
ALTER TABLE "NicknameAssignment" ADD CONSTRAINT "NicknameAssignment_cross_authority" CHECK ("authorUserId" <> "targetUserId");
ALTER TABLE "NicknameAssignment" ADD CONSTRAINT "NicknameAssignment_author_member" FOREIGN KEY ("coupleId", "authorUserId") REFERENCES "Membership"("coupleId", "userId") ON DELETE CASCADE;
ALTER TABLE "NicknameAssignment" ADD CONSTRAINT "NicknameAssignment_target_member" FOREIGN KEY ("coupleId", "targetUserId") REFERENCES "Membership"("coupleId", "userId") ON DELETE CASCADE;
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_recoverable_only_while_current" CHECK (("consumedAt" IS NULL AND "revokedAt" IS NULL) = ("codeEnvelope" IS NOT NULL));

CREATE FUNCTION enforce_couple_members() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid;
BEGIN
  IF TG_TABLE_NAME = 'Couple' THEN
    target := COALESCE(NEW.id, OLD.id);
  ELSE
    target := COALESCE(NEW."coupleId", OLD."coupleId");
  END IF;
  IF EXISTS (SELECT 1 FROM "Couple" WHERE id = target AND status <> 'ENDED')
     AND (SELECT count(*) FROM "Membership" WHERE "coupleId" = target AND "endedAt" IS NULL) <> 2 THEN
    RAISE EXCEPTION 'A current couple requires two distinct members' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM "Couple" WHERE id = target AND status = 'ACTIVE')
     AND (SELECT count(*) FROM "NicknameAssignment" WHERE "coupleId" = target) <> 2 THEN
    RAISE EXCEPTION 'An active couple requires both cross nicknames' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "Couple_exactly_two_members" AFTER INSERT OR UPDATE OR DELETE ON "Membership"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_couple_members();

CREATE CONSTRAINT TRIGGER "Couple_members_required" AFTER INSERT OR UPDATE ON "Couple"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_couple_members();
CREATE CONSTRAINT TRIGGER "Couple_active_nicknames_required" AFTER INSERT OR UPDATE OR DELETE ON "NicknameAssignment"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_couple_members();
