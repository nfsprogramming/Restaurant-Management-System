-- Novelty 3 (order flow intelligence): per-order lifecycle extraction queries
-- filter Notification by the orderId embedded in the event payload. A
-- functional index makes each per-order lookup an index scan instead of a
-- scan of the (type, createdAt) range; the feed itself only ever grows.
CREATE INDEX IF NOT EXISTS "Notification_orderId_createdAt_idx"
  ON "Notification" ((data->>'orderId'), "createdAt");
