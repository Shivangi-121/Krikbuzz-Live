-- Persistent cache table for quota-efficient captain research & portraits.

CREATE TABLE "captain_enrichment_cache" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "teamName" TEXT NOT NULL,
    "playerId" TEXT,
    "captainName" TEXT,
    "designation" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "playingRole" TEXT,
    "battingStyle" TEXT,
    "bowlingStyle" TEXT,
    "profileSummary" TEXT,
    "imageUrl" TEXT,
    "imageSourceUrl" TEXT,
    "verificationStatus" TEXT NOT NULL DEFAULT 'UNAVAILABLE',
    "sourcesJson" TEXT NOT NULL DEFAULT '[]',
    "confidenceReasonsJson" TEXT NOT NULL DEFAULT '[]',
    "provider" TEXT NOT NULL DEFAULT 'groq_browser_search',
    "model" TEXT,
    "researchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "captain_enrichment_cache_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "captain_enrichment_cache_matchId_teamId_key" ON "captain_enrichment_cache"("matchId", "teamId");
CREATE INDEX "captain_enrichment_cache_matchId_idx" ON "captain_enrichment_cache"("matchId");
CREATE INDEX "captain_enrichment_cache_expiresAt_idx" ON "captain_enrichment_cache"("expiresAt");
