-- AlterTable: persist prediction settlement metadata
ALTER TABLE "predictions"
ADD COLUMN "actualRuns" INTEGER,
ADD COLUMN "settledAt" TIMESTAMP(3);

-- AlterTable: persist moderation source for approved chat messages
ALTER TABLE "chat_messages"
ADD COLUMN "moderationSource" TEXT NOT NULL DEFAULT 'rule_fallback';

-- CreateIndex: fast ordered lookup of approved chat messages per match
CREATE INDEX "chat_messages_matchId_moderationStatus_createdAt_idx"
ON "chat_messages"("matchId", "moderationStatus", "createdAt");
