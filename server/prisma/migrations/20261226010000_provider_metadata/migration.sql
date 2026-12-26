-- Incremental migration for external cricket data provider metadata.
-- Keeps existing demo match, innings, balls, users, predictions, and chat messages intact.

-- CreateEnum
CREATE TYPE "MatchSource" AS ENUM ('DEMO', 'PROVIDER');

-- AlterTable: matches
ALTER TABLE "matches"
  ADD COLUMN "source" "MatchSource" NOT NULL DEFAULT 'DEMO',
  ADD COLUMN "provider" TEXT,
  ADD COLUMN "externalId" TEXT,
  ADD COLUMN "tournament" TEXT,
  ADD COLUMN "format" TEXT,
  ADD COLUMN "statusText" TEXT,
  ADD COLUMN "lastSyncedAt" TIMESTAMP(3);

-- AlterTable: balls
ALTER TABLE "balls"
  ADD COLUMN "externalEventId" TEXT,
  ADD COLUMN "commentarySource" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "matches_provider_externalId_key" ON "matches"("provider", "externalId");
CREATE INDEX "matches_source_status_idx" ON "matches"("source", "status");
CREATE UNIQUE INDEX "balls_matchId_externalEventId_key" ON "balls"("matchId", "externalEventId");
