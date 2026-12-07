DROP INDEX "tables_active_name_idx";--> statement-breakpoint
ALTER TABLE "tables" ADD COLUMN "bots" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "tables_active_name_idx" ON "tables" USING btree (lower("name")) WHERE "tables"."status" in ('lobby', 'playing') and "tables"."bots" is null;