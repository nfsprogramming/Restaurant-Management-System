-- Novelty 8 — offline-first idempotency store.
--
-- Replayed offline mutations must be recognised at the storage layer, not by
-- convention. The primary key is the client-generated idempotency key, so a
-- second delivery of the same mutation fails on insert and the service returns
-- the response recorded on the first delivery instead of executing twice.
--
-- This is a NEW, frontend-paired table with no Java counterpart (the Java
-- console has no offline queue). No existing table is altered.

-- CreateTable
CREATE TABLE IF NOT EXISTS "IdempotencyRecord" (
    "key" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "statusCode" INTEGER NOT NULL,
    "response" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "IdempotencyRecord_userId_createdAt_idx" ON "IdempotencyRecord"("userId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "IdempotencyRecord_createdAt_idx" ON "IdempotencyRecord"("createdAt");
