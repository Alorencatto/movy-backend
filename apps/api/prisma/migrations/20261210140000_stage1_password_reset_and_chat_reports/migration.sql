-- CreateTable password_reset_tokens (#14)
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "requested_ip" VARCHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");
CREATE INDEX "idx_password_reset_tokens_user_created" ON "password_reset_tokens"("user_id", "created_at" DESC);
CREATE INDEX "idx_password_reset_tokens_ip_created" ON "password_reset_tokens"("requested_ip", "created_at" DESC);

ALTER TABLE "password_reset_tokens"
  ADD CONSTRAINT "password_reset_tokens_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable chat_message_reports (#9)
CREATE TABLE "chat_message_reports" (
    "id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "reporter_id" UUID NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "chat_message_reports_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uq_chat_message_reports_message_reporter" ON "chat_message_reports"("message_id", "reporter_id");
CREATE INDEX "idx_chat_message_reports_reporter_created" ON "chat_message_reports"("reporter_id", "created_at" DESC);

ALTER TABLE "chat_message_reports"
  ADD CONSTRAINT "chat_message_reports_thread_id_fkey"
  FOREIGN KEY ("thread_id") REFERENCES "chat_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "chat_message_reports"
  ADD CONSTRAINT "chat_message_reports_message_id_fkey"
  FOREIGN KEY ("message_id") REFERENCES "chat_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "chat_message_reports"
  ADD CONSTRAINT "chat_message_reports_reporter_id_fkey"
  FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
