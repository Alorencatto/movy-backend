-- CreateEnum
CREATE TYPE "PushPlatform" AS ENUM ('IOS', 'ANDROID', 'WEB');
CREATE TYPE "OutboxNotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');
CREATE TYPE "HealthMetricType" AS ENUM ('HEART_RATE', 'ACTIVE_ENERGY', 'STEPS', 'WORKOUT_HEART_RATE');
CREATE TYPE "HealthMetricSource" AS ENUM ('APPLE_HEALTH', 'APPLE_WATCH', 'GOOGLE_FIT', 'MANUAL');

-- AlterTable
ALTER TABLE "media_assets"
ADD COLUMN "duration_seconds" INTEGER,
ADD COLUMN "width" INTEGER,
ADD COLUMN "height" INTEGER;

-- CreateTable
CREATE TABLE "device_push_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "platform" "PushPlatform" NOT NULL,
    "token" VARCHAR(512) NOT NULL,
    "app_version" VARCHAR(64),
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "device_push_tokens_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "outbox_notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" VARCHAR(80) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxNotificationStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(6),
    "error" VARCHAR(500),

    CONSTRAINT "outbox_notifications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "chat_threads" (
    "id" UUID NOT NULL,
    "trainer_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "chat_threads_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(6),

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "health_metric_samples" (
    "id" UUID NOT NULL,
    "trainee_id" UUID NOT NULL,
    "type" "HealthMetricType" NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "unit" VARCHAR(32) NOT NULL,
    "source" "HealthMetricSource" NOT NULL,
    "session_id" UUID,
    "raw_ref" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "health_metric_samples_pkey" PRIMARY KEY ("id")
);

-- Indexes / FKs
CREATE UNIQUE INDEX "uq_device_push_tokens_user_token" ON "device_push_tokens"("user_id", "token");
CREATE INDEX "idx_device_push_tokens_user_revoked" ON "device_push_tokens"("user_id", "revoked_at");
ALTER TABLE "device_push_tokens" ADD CONSTRAINT "device_push_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "idx_outbox_notifications_status_created" ON "outbox_notifications"("status", "created_at");
CREATE INDEX "idx_outbox_notifications_user_created" ON "outbox_notifications"("user_id", "created_at" DESC);
ALTER TABLE "outbox_notifications" ADD CONSTRAINT "outbox_notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "uq_chat_threads_pair" ON "chat_threads"("trainer_id", "student_id");
CREATE INDEX "idx_chat_threads_student_updated" ON "chat_threads"("student_id", "updated_at" DESC);
CREATE INDEX "idx_chat_threads_trainer_updated" ON "chat_threads"("trainer_id", "updated_at" DESC);
ALTER TABLE "chat_threads" ADD CONSTRAINT "chat_threads_trainer_id_fkey" FOREIGN KEY ("trainer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "chat_threads" ADD CONSTRAINT "chat_threads_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "idx_chat_messages_thread_created" ON "chat_messages"("thread_id", "created_at" DESC, "id" DESC);
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "chat_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "uq_health_metrics_trainee_source_raw" ON "health_metric_samples"("trainee_id", "source", "raw_ref");
CREATE INDEX "idx_health_metrics_session" ON "health_metric_samples"("session_id");
CREATE INDEX "idx_health_metrics_trainee_recorded" ON "health_metric_samples"("trainee_id", "recorded_at" DESC);
ALTER TABLE "health_metric_samples" ADD CONSTRAINT "health_metric_samples_trainee_id_fkey" FOREIGN KEY ("trainee_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "health_metric_samples" ADD CONSTRAINT "health_metric_samples_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "workout_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
