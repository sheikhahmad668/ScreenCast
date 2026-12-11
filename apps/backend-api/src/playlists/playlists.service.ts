import { HttpStatus, Injectable } from '@nestjs/common';
import type { PlaylistInput } from '@screencast/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { AppError, notFound } from '../common/errors';
import { AuditService } from '../audit/audit.service';
import { VideosService } from '../videos/videos.service';
import type { AuthContext } from '../auth/auth.types';

/** Ordered lists of validated videos that screens play in sequence (optionally looping). */
@Injectable()
export class PlaylistsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly videos: VideosService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.prisma.client;
  }

  async list(organizationId: string) {
    const rows = await this.db.playlist.findMany({
      where: { organizationId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      include: { items: { orderBy: { position: 'asc' }, take: 1, include: { videoSource: { select: { thumbnailUrl: true, title: true } } } }, _count: { select: { items: true } } },
    });
    return rows.map((p) => ({ id: p.id, name: p.name, description: p.description, loop: p.loop, items: p._count.items, cover: p.items[0]?.videoSource ?? null, createdAt: p.createdAt }));
  }

  async get(organizationId: string, id: string) {
    const p = await this.db.playlist.findFirst({ where: { id, organizationId, deletedAt: null }, include: { items: { orderBy: { position: 'asc' }, include: { videoSource: true } } } });
    if (!p) throw notFound('Playlist');
    const totalSeconds = p.items.reduce((s, i) => s + (i.videoSource.durationSeconds ?? 0), 0);
    return { ...p, totalSeconds, durationKnown: p.items.every((i) => i.videoSource.durationSeconds !== null) };
  }

  async create(auth: AuthContext, input: PlaylistInput) {
    // Validate every item against provider rules first; nothing is saved if one fails.
    const sources = [];
    for (const [i, url] of input.urls.entries()) {
      try {
        sources.push((await this.videos.createFromUrl(auth.organizationId, auth.userId, url)).source);
      } catch (e) {
        const err = e as AppError;
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'PLAYLIST_ITEM_INVALID', `Item ${i + 1}: ${err.message}`, { index: i });
      }
    }
    const p = await this.db.playlist.create({
      data: {
        organizationId: auth.organizationId,
        name: input.name,
        description: input.description,
        loop: input.loop,
        createdById: auth.userId,
        items: { create: sources.map((s, position) => ({ videoSourceId: s.id, position, durationSeconds: s.durationSeconds })) },
      },
    });
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'playlist.create', resourceType: 'playlist', resourceId: p.id, metadata: { items: sources.length } });
    return this.get(auth.organizationId, p.id);
  }

  async remove(auth: AuthContext, id: string) {
    const p = await this.db.playlist.findFirst({ where: { id, organizationId: auth.organizationId, deletedAt: null } });
    if (!p) throw notFound('Playlist');
    const running = await this.db.broadcast.count({ where: { playlistId: id, status: { in: ['ACTIVE', 'PAUSED', 'SCHEDULED'] } } });
    if (running) throw new AppError(HttpStatus.CONFLICT, 'PLAYLIST_IN_USE', 'This playlist is used by a running or scheduled broadcast.');
    await this.db.playlist.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'playlist.delete', resourceType: 'playlist', resourceId: id });
    return { deleted: true };
  }
}
