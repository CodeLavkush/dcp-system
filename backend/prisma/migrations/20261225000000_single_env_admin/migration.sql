-- Pre-flight check: abort cleanly before modifying any data if multiple Escalation_config rows exist.
DO $$
BEGIN
    IF (SELECT COUNT(*) FROM "Escalation_config") > 1 THEN
        RAISE EXCEPTION 'Cannot migrate Escalation_config to singleton schema: % rows exist. Consolidate to at most 1 row before running this migration.',
            (SELECT COUNT(*) FROM "Escalation_config");
    END IF;
END $$;

-- Drop foreign keys referencing "Admin" BEFORE dropping columns or the "Admin" table
-- (notably "Escalation_config_admin_id_fkey", which uses ON DELETE CASCADE).
ALTER TABLE "Room" DROP CONSTRAINT IF EXISTS "Room_admin_id_fkey";
ALTER TABLE "Escalation_config" DROP CONSTRAINT IF EXISTS "Escalation_config_admin_id_fkey";
ALTER TABLE "Worker" DROP CONSTRAINT IF EXISTS "Worker_admin_id_fkey";

-- Drop legacy Admin-scoped indexes.
DROP INDEX IF EXISTS "Room_admin_id_idx";
DROP INDEX IF EXISTS "Escalation_config_admin_id_key";
DROP INDEX IF EXISTS "Worker_admin_id_idx";

-- Drop "admin_id" foreign-key columns from domain tables.
ALTER TABLE "Room" DROP COLUMN IF EXISTS "admin_id";
ALTER TABLE "Worker" DROP COLUMN IF EXISTS "admin_id";
ALTER TABLE "Escalation_config" DROP COLUMN IF EXISTS "admin_id";

-- Enforce singleton semantics on "Escalation_config" while preserving the existing config row.
ALTER TABLE "Escalation_config"
    ADD COLUMN IF NOT EXISTS "singleton_key" INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'Escalation_config_singleton_key_check'
    ) THEN
        ALTER TABLE "Escalation_config"
            ADD CONSTRAINT "Escalation_config_singleton_key_check" CHECK ("singleton_key" = 1);
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "Escalation_config_singleton_key_key"
    ON "Escalation_config"("singleton_key");

-- Remove the obsolete PostgreSQL "Admin" credentials table.
DROP INDEX IF EXISTS "Admin_secret_code_key";
DROP TABLE IF EXISTS "Admin";
