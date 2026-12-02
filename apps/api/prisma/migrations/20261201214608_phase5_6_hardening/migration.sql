ALTER TABLE "destinations"
  ADD COLUMN "rate_limit_requests_per_minute" INTEGER,
  ADD COLUMN "rate_limit_window_started_at" TIMESTAMP(3),
  ADD COLUMN "rate_limit_requests_in_window" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "deliveries"
  ADD COLUMN "delayed_by_rate_limit" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "rate_limit_delay_count" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "worker_heartbeats"
  ADD COLUMN "concurrency" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "active_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "failed_count" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "deliveries_pending_claim_idx"
  ON "deliveries"("status", "next_attempt_at", "destination_id");
