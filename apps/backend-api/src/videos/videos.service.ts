import { HttpStatus, Injectable } from '@nestjs/common';
import { inspectVideoUrl, PROVIDERS } from '@screencast/provider-adapters';
import { PrismaService } from '../prisma/prisma.service';
import { AppError } from '../common/errors';
import { VideoMetadataService } from './metadata.service';

export interface ValidationReport {
  valid: boolean;
  broadcastable: boolean;
  provider?: string;
  providerLabel?: string;
  providerStatus?: string;
  videoId?: string;
  canonicalUrl?: string;
  startSeconds?: number;
  title?: string;
  authorName?: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
  isLive?: boolean;
  embeddable?: boolean;
  capabilities?: Record<string, boolean>;
  limitations: string[];
  warnings: string[];
  error?: { code: string; message: string };
}

@Injectable()
export class VideosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metadata: VideoMetadataService,
  ) {}

  /** Full validation pipeline: identify → parse → capability check → official metadata. */
  async validate(url: string): Promise<ValidationReport> {
    const inspected = inspectVideoUrl(url);
    const { parsed, provider } = inspected;
    if (!parsed.ok) {
      return {
        valid: false,
        broadcastable: false,
        provider: parsed.provider,
        providerLabel: provider?.label,
        limitations: provider?.limitations ?? [],
        warnings: [],
        error: { code: parsed.code, message: parsed.message },
      };
    }
    const base: ValidationReport = {
      valid: true,
      broadcastable: inspected.broadcastable,
      provider: parsed.provider,
      providerLabel: provider!.label,
      providerStatus: provider!.status,
      videoId: parsed.videoId,
      canonicalUrl: parsed.canonicalUrl,
      startSeconds: parsed.startSeconds,
      capabilities: { ...provider!.capabilities },
      limitations: provider!.limitations,
      warnings: [],
    };
    if (!inspected.broadcastable) {
      base.error = {
        code: 'UNSUPPORTED_CAPABILITY',
        message:
          provider!.status === 'restricted'
            ? `${provider!.label} does not offer an official embed with remote playback control, so it cannot be broadcast.`
            : `${provider!.label} playback is not available in this release yet.`,
      };
      return base;
    }
    const m = await this.metadata.fetch(parsed.provider, parsed.videoId, parsed.canonicalUrl);
    Object.assign(base, {
      title: m.title,
      authorName: m.authorName,
      thumbnailUrl: m.thumbnailUrl,
      durationSeconds: m.durationSeconds,
      isLive: m.isLive ?? parsed.isLiveHint,
      embeddable: m.embeddable,
    });
    base.warnings.push(...m.warnings);
    if (m.errorCode === 'EMBED_DISABLED' || m.errorCode === 'VIDEO_UNAVAILABLE') {
      base.broadcastable = false;
      base.error = { code: m.errorCode, message: m.errorMessage! };
    }
    return base;
  }

  /** Validates and stores (upserts) a video source for the organization. */
  async createFromUrl(organizationId: string, userId: string, url: string) {
    const report = await this.validate(url);
    if (!report.valid || !report.broadcastable) {
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, report.error?.code ?? 'INVALID_VIDEO', report.error?.message ?? 'This video cannot be broadcast.', { report });
    }
    const data = {
      originalUrl: url.slice(0, 2048),
      canonicalUrl: report.canonicalUrl!,
      title: report.title?.slice(0, 500),
      authorName: report.authorName?.slice(0, 200),
      thumbnailUrl: report.thumbnailUrl,
      durationSeconds: report.durationSeconds,
      isLive: report.isLive ?? false,
      embeddable: report.embeddable,
      capabilities: report.capabilities ?? {},
      validatedAt: new Date(),
      deletedAt: null,
    };
    const source = await this.prisma.client.videoSource.upsert({
      where: { organizationId_provider_providerVideoId: { organizationId, provider: report.provider as never, providerVideoId: report.videoId! } },
      update: data,
      create: { ...data, organizationId, provider: report.provider as never, providerVideoId: report.videoId!, createdById: userId },
    });
    return { source, report };
  }

  async list(organizationId: string, page: number, pageSize: number) {
    const where = { organizationId, deletedAt: null };
    const [items, total] = await this.prisma.client.$transaction([
      this.prisma.client.videoSource.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.client.videoSource.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  providers() {
    return Object.values(PROVIDERS);
  }
}
