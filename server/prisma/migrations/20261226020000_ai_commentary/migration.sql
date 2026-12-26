-- Separate columns for AI-generated commentary so it is never mixed with official provider commentary.

ALTER TABLE "balls"
  ADD COLUMN "aiCommentary" TEXT,
  ADD COLUMN "aiCommentaryAt" TIMESTAMP(3);
