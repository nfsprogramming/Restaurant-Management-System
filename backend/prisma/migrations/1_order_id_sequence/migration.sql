-- Phase 6 — Order id generation (Java IdGenerator parity).
-- Java: private static int orderCounter = 1000; generateOrderId() { return "ORD" + ++orderCounter; }
-- First generated id must be ORD1001, then ORD1002, ... persisted across restarts.
CREATE SEQUENCE IF NOT EXISTS "order_id_seq" START WITH 1001;
