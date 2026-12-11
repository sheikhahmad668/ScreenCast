-- AlterTable
ALTER TABLE "broadcasts" ADD COLUMN     "origin_schedule_id" UUID,
ADD COLUMN     "playlist_id" UUID;

-- AlterTable
ALTER TABLE "schedule_assignments" ADD COLUMN     "tag_id" UUID;

-- AlterTable
ALTER TABLE "schedules" ADD COLUMN     "config" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "fallback_video_source_id" UUID,
ADD COLUMN     "last_occurrence_key" VARCHAR(40),
ADD COLUMN     "last_run_at" TIMESTAMPTZ,
ADD COLUMN     "playlist_id" UUID,
ADD COLUMN     "target_all" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "video_source_id" UUID;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "mfa_pending_secret_enc" TEXT,
ADD COLUMN     "mfa_recovery_codes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "user_invitations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "role_id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "invited_by_id" UUID,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "accepted_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_leases" (
    "name" VARCHAR(64) NOT NULL,
    "holder" VARCHAR(120) NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "job_leases_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_invitations_token_hash_key" ON "user_invitations"("token_hash");

-- CreateIndex
CREATE INDEX "user_invitations_organization_id_email_idx" ON "user_invitations"("organization_id", "email");

-- AddForeignKey
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_playlist_id_fkey" FOREIGN KEY ("playlist_id") REFERENCES "playlists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_origin_schedule_id_fkey" FOREIGN KEY ("origin_schedule_id") REFERENCES "schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_video_source_id_fkey" FOREIGN KEY ("video_source_id") REFERENCES "video_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_playlist_id_fkey" FOREIGN KEY ("playlist_id") REFERENCES "playlists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
