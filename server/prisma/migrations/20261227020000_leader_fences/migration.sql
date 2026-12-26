-- CreateTable: monotonic fencing epochs for distributed leader safety
CREATE TABLE "leader_fences" (
    "fenceKey" TEXT NOT NULL,
    "epoch" BIGINT NOT NULL DEFAULT 0,
    "ownerId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leader_fences_pkey" PRIMARY KEY ("fenceKey")
);
