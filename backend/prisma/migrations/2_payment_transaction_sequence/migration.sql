-- Phase 9 — Payment transaction id generation (Java IdGenerator parity).
-- Java: private static int transactionCounter = 10000;
--       generateTransactionId() { return "TXN" + (++transactionCounter); }
-- First generated id must be TXN10001, then TXN10002, ... persisted across restarts.
CREATE SEQUENCE IF NOT EXISTS "payment_txn_seq" START WITH 10001;
