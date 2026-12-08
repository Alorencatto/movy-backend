-- CreateEnum
CREATE TYPE "EmailDeliveryStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');

-- AlterTable
ALTER TABLE "invitations"
ADD COLUMN "invitee_email" VARCHAR(255),
ADD COLUMN "last_email_sent_at" TIMESTAMPTZ(6),
ADD COLUMN "email_delivery_status" "EmailDeliveryStatus" NOT NULL DEFAULT 'SKIPPED';
