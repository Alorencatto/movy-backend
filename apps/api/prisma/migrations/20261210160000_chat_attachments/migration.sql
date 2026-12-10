CREATE TYPE "MediaPurpose" AS ENUM ('EXERCISE', 'CHAT');

ALTER TABLE "media_assets" ADD COLUMN "purpose" "MediaPurpose" NOT NULL DEFAULT 'EXERCISE';
ALTER TABLE "chat_messages" ADD COLUMN "deleted_at" TIMESTAMPTZ(6);

CREATE TABLE "chat_attachments" (
  "id" UUID PRIMARY KEY,
  "message_id" UUID NOT NULL REFERENCES "chat_messages"("id") ON DELETE CASCADE,
  "media_id" UUID NOT NULL REFERENCES "media_assets"("id") ON DELETE CASCADE,
  "position" INTEGER NOT NULL
);

CREATE UNIQUE INDEX "chat_attachments_media_id_key" ON "chat_attachments"("media_id");
CREATE UNIQUE INDEX "chat_attachments_message_id_position_key" ON "chat_attachments"("message_id", "position");
