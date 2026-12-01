-- DropIndex
DROP INDEX "deliveries_event_id_destination_id_key";

-- AlterTable
ALTER TABLE "deliveries" ADD COLUMN     "is_replay" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "replayed_from_id" TEXT;

-- CreateTable
CREATE TABLE "worker_heartbeats" (
    "id" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_heartbeat_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "poll_interval_ms" INTEGER NOT NULL,
    "processed_count" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',

    CONSTRAINT "worker_heartbeats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "worker_heartbeats_last_heartbeat_at_idx" ON "worker_heartbeats"("last_heartbeat_at");

-- CreateIndex
CREATE INDEX "deliveries_event_id_destination_id_idx" ON "deliveries"("event_id", "destination_id");
