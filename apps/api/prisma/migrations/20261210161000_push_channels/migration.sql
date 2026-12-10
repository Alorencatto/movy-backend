ALTER TABLE "device_push_tokens" ALTER COLUMN "token" TYPE VARCHAR(1024);
ALTER TABLE "outbox_notifications"
  ADD COLUMN "available_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "lease_until" TIMESTAMPTZ,
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "retry_token_ids" UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN "event_key" VARCHAR(255);
CREATE UNIQUE INDEX "outbox_notifications_event_key_key" ON "outbox_notifications" ("event_key");

CREATE TABLE "notification_preferences" (
  "user_id" UUID PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "chat" BOOLEAN NOT NULL DEFAULT TRUE,
  "treino" BOOLEAN NOT NULL DEFAULT TRUE,
  "aula" BOOLEAN NOT NULL DEFAULT TRUE,
  "sessao" BOOLEAN NOT NULL DEFAULT TRUE,
  "parado" BOOLEAN NOT NULL DEFAULT FALSE,
  "conta" BOOLEAN NOT NULL DEFAULT TRUE
);
