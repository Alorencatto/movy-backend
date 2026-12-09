-- CreateEnum
CREATE TYPE "ExternalProvider" AS ENUM ('STRAVA', 'COROS');
CREATE TYPE "ExternalActivityStatus" AS ENUM ('ACTIVE', 'DELETED');
CREATE TYPE "ActivityMatchStatus" AS ENUM ('UNMATCHED', 'SUGGESTED', 'MATCHED', 'IGNORED');
CREATE TYPE "RunExecutionSource" AS ENUM ('APP', 'MANUAL', 'STRAVA');
CREATE TYPE "SyncJobType" AS ENUM ('BACKFILL_ACTIVITIES', 'IMPORT_ACTIVITY', 'DELETE_ACTIVITY', 'REFRESH_TOKEN', 'REVOKE_CONNECTION');
CREATE TYPE "SyncJobStatus" AS ENUM ('PENDING', 'RUNNING', 'DONE', 'FAILED', 'DEAD');
CREATE TYPE "WebhookEventStatus" AS ENUM ('RECEIVED', 'PROCESSING', 'PROCESSED', 'IGNORED', 'FAILED');

-- AlterTable users
ALTER TABLE "users" ADD COLUMN "timezone" VARCHAR(64) NOT NULL DEFAULT 'America/Sao_Paulo';

-- AlterTable workout_sessions
ALTER TABLE "workout_sessions" ADD COLUMN "modality" "WorkoutModality" NOT NULL DEFAULT 'STRENGTH';
ALTER TABLE "workout_sessions" ADD COLUMN "run_data_removed_at" TIMESTAMPTZ(6);

-- CreateTable oauth_states
CREATE TABLE "oauth_states" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" VARCHAR(32) NOT NULL,
    "state_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "oauth_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable strava_connections
CREATE TABLE "strava_connections" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "athlete_id" BIGINT NOT NULL,
    "access_token_enc" TEXT NOT NULL,
    "refresh_token_enc" TEXT NOT NULL,
    "token_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "key_version" INTEGER NOT NULL DEFAULT 1,
    "scope" VARCHAR(255) NOT NULL,
    "consent_at" TIMESTAMPTZ(6) NOT NULL,
    "consent_policy_version" VARCHAR(32) NOT NULL,
    "last_sync_at" TIMESTAMPTZ(6),
    "last_webhook_at" TIMESTAMPTZ(6),
    "last_sync_error" VARCHAR(500),
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "strava_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable external_activities
CREATE TABLE "external_activities" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" "ExternalProvider" NOT NULL DEFAULT 'STRAVA',
    "provider_activity_id" VARCHAR(64) NOT NULL,
    "sport_type" VARCHAR(40) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "elapsed_seconds" INTEGER NOT NULL,
    "moving_seconds" INTEGER NOT NULL,
    "distance_meters" INTEGER NOT NULL,
    "elevation_gain_m" INTEGER,
    "avg_speed_mps" DOUBLE PRECISION,
    "max_speed_mps" DOUBLE PRECISION,
    "avg_heart_rate" INTEGER,
    "max_heart_rate" INTEGER,
    "avg_cadence" INTEGER,
    "calories" INTEGER,
    "is_manual" BOOLEAN NOT NULL DEFAULT false,
    "visibility" VARCHAR(24),
    "splits" JSONB NOT NULL,
    "status" "ExternalActivityStatus" NOT NULL DEFAULT 'ACTIVE',
    "match_status" "ActivityMatchStatus" NOT NULL DEFAULT 'UNMATCHED',
    "match_confidence" INTEGER,
    "matched_session_id" UUID,
    "connection_id" UUID,
    "fetched_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "external_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable session_runs
CREATE TABLE "session_runs" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "source" "RunExecutionSource" NOT NULL,
    "external_activity_id" UUID,
    "distance_meters" INTEGER NOT NULL,
    "moving_seconds" INTEGER NOT NULL,
    "elapsed_seconds" INTEGER NOT NULL,
    "avg_pace_sec_per_km" INTEGER,
    "best_pace_sec_per_km" INTEGER,
    "avg_heart_rate" INTEGER,
    "max_heart_rate" INTEGER,
    "elevation_gain_m" INTEGER,
    "calories" INTEGER,
    "data_removed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "session_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable session_run_segments
CREATE TABLE "session_run_segments" (
    "id" UUID NOT NULL,
    "session_run_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "target_segment_id" UUID,
    "distance_meters" INTEGER,
    "duration_seconds" INTEGER,
    "avg_pace_sec_per_km" INTEGER,
    "avg_heart_rate" INTEGER,
    "max_heart_rate" INTEGER,
    "elevation_gain_m" INTEGER,
    CONSTRAINT "session_run_segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable strava_webhook_events
CREATE TABLE "strava_webhook_events" (
    "id" UUID NOT NULL,
    "object_type" VARCHAR(16) NOT NULL,
    "object_id" VARCHAR(64) NOT NULL,
    "aspect_type" VARCHAR(16) NOT NULL,
    "owner_id" VARCHAR(64) NOT NULL,
    "subscription_id" VARCHAR(32),
    "event_time" TIMESTAMPTZ(6) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "WebhookEventStatus" NOT NULL DEFAULT 'RECEIVED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" VARCHAR(500),
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),
    CONSTRAINT "strava_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable sync_jobs
CREATE TABLE "sync_jobs" (
    "id" UUID NOT NULL,
    "type" "SyncJobType" NOT NULL,
    "user_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "SyncJobStatus" NOT NULL DEFAULT 'PENDING',
    "run_after" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" VARCHAR(500),
    "locked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "sync_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable strava_api_quota
CREATE TABLE "strava_api_quota" (
    "id" UUID NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001',
    "short_reset_at" TIMESTAMPTZ(6) NOT NULL,
    "short_used" INTEGER NOT NULL DEFAULT 0,
    "short_limit" INTEGER NOT NULL DEFAULT 100,
    "daily_reset_at" TIMESTAMPTZ(6) NOT NULL,
    "daily_used" INTEGER NOT NULL DEFAULT 0,
    "daily_limit" INTEGER NOT NULL DEFAULT 1000,
    "read_short_used" INTEGER NOT NULL DEFAULT 0,
    "read_daily_used" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "strava_api_quota_pkey" PRIMARY KEY ("id")
);

INSERT INTO "strava_api_quota" ("id", "short_reset_at", "daily_reset_at", "updated_at")
VALUES (
  '00000000-0000-0000-0000-000000000001',
  CURRENT_TIMESTAMP,
  date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE 'UTC') + INTERVAL '1 day',
  CURRENT_TIMESTAMP
);

-- Indexes / uniques
CREATE UNIQUE INDEX "oauth_states_state_hash_key" ON "oauth_states"("state_hash");
CREATE INDEX "idx_oauth_states_user_provider" ON "oauth_states"("user_id", "provider");

CREATE UNIQUE INDEX "strava_connections_user_id_key" ON "strava_connections"("user_id");
CREATE UNIQUE INDEX "strava_connections_athlete_id_key" ON "strava_connections"("athlete_id");
CREATE INDEX "idx_strava_connections_revoked" ON "strava_connections"("revoked_at");

CREATE UNIQUE INDEX "uq_external_activities_user_provider_activity" ON "external_activities"("user_id", "provider", "provider_activity_id");
CREATE INDEX "idx_external_activities_user_status_started" ON "external_activities"("user_id", "status", "started_at" DESC);
CREATE INDEX "idx_external_activities_session" ON "external_activities"("matched_session_id");

CREATE UNIQUE INDEX "session_runs_session_id_key" ON "session_runs"("session_id");
CREATE UNIQUE INDEX "session_runs_external_activity_id_key" ON "session_runs"("external_activity_id");

CREATE UNIQUE INDEX "uq_session_run_segments_position" ON "session_run_segments"("session_run_id", "position");

CREATE UNIQUE INDEX "uq_webhook_event_dedupe" ON "strava_webhook_events"("object_type", "object_id", "aspect_type", "event_time");
CREATE INDEX "idx_webhook_events_status_received" ON "strava_webhook_events"("status", "received_at");

CREATE INDEX "idx_sync_jobs_status_run_after" ON "sync_jobs"("status", "run_after");
CREATE INDEX "idx_sync_jobs_user_type_status" ON "sync_jobs"("user_id", "type", "status");

-- ForeignKeys
ALTER TABLE "oauth_states" ADD CONSTRAINT "oauth_states_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "strava_connections" ADD CONSTRAINT "strava_connections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "external_activities" ADD CONSTRAINT "external_activities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "external_activities" ADD CONSTRAINT "external_activities_matched_session_id_fkey" FOREIGN KEY ("matched_session_id") REFERENCES "workout_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "external_activities" ADD CONSTRAINT "external_activities_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "strava_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "session_runs" ADD CONSTRAINT "session_runs_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "workout_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "session_runs" ADD CONSTRAINT "session_runs_external_activity_id_fkey" FOREIGN KEY ("external_activity_id") REFERENCES "external_activities"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "session_run_segments" ADD CONSTRAINT "session_run_segments_session_run_id_fkey" FOREIGN KEY ("session_run_id") REFERENCES "session_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "session_run_segments" ADD CONSTRAINT "session_run_segments_target_segment_id_fkey" FOREIGN KEY ("target_segment_id") REFERENCES "workout_segments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sync_jobs" ADD CONSTRAINT "sync_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
