-- CreateEnum
CREATE TYPE "CircuitState" AS ENUM ('CLOSED', 'OPEN', 'HALF_OPEN');

-- DropIndex
DROP INDEX "deliveries_pending_claim_idx";

-- AlterTable
ALTER TABLE "destinations" ADD COLUMN     "circuit_consecutive_failures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "circuit_consecutive_successes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "circuit_failure_threshold" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "circuit_half_open_in_flight" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "circuit_half_open_max_probes" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "circuit_half_open_probe_reserved_at" TIMESTAMP(3),
ADD COLUMN     "circuit_last_failure_at" TIMESTAMP(3),
ADD COLUMN     "circuit_last_success_at" TIMESTAMP(3),
ADD COLUMN     "circuit_open_duration_ms" INTEGER NOT NULL DEFAULT 60000,
ADD COLUMN     "circuit_open_until" TIMESTAMP(3),
ADD COLUMN     "circuit_opened_at" TIMESTAMP(3),
ADD COLUMN     "circuit_state" "CircuitState" NOT NULL DEFAULT 'CLOSED',
ADD COLUMN     "circuit_success_threshold" INTEGER NOT NULL DEFAULT 2;

-- CreateIndex
CREATE INDEX "destinations_circuit_state_circuit_open_until_idx" ON "destinations"("circuit_state", "circuit_open_until");
