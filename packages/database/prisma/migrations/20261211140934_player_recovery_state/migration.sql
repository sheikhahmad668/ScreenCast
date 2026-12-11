-- AlterTable
ALTER TABLE "device_status" ADD COLUMN     "fallback_active" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "playlist_index" INTEGER;
