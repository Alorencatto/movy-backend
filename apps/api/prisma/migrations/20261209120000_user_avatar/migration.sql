-- AlterTable
ALTER TABLE "users" ADD COLUMN "avatar_media_id" UUID;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_avatar_media_id_fkey" FOREIGN KEY ("avatar_media_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "idx_users_avatar_media" ON "users"("avatar_media_id");
