import { HttpStatus, Injectable } from '@nestjs/common';
import type { DeviceInfo, RegisterDeviceInput } from '@screencast/shared-types';
import { formatScreenCode } from '@screencast/shared-types';
import { env } from '../config/env';
import { AppError } from '../common/errors';
import { normalizePairingCode, pairingCode, pepperHash, randomToken, safeEqual } from '../common/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BillingService } from '../billing/billing.service';
import type { AuthContext } from '../auth/auth.types';

/**
 * Secure 3-step pairing:
 *  1. Player requests a code   -> shows code + QR (no account, rate limited, expires).
 *  2. Administrator enters code -> code bound to the organization (status REGISTERED).
 *  3. On-device approval        -> device record + credential created, code consumed (single use).
 * The device credential is returned exactly once, to the holder of the claim secret.
 */
@Injectable()
export class PairingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly billing: BillingService,
  ) {}

  private get db() {
    return this.prisma.client;
  }

  async createCode(device: DeviceInfo, ip?: string) {
    const claimSecret = randomToken(32);
    const expiresAt = new Date(Date.now() + env().PAIRING_CODE_TTL_SECONDS * 1000);
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = pairingCode();
      try {
        const row = await this.db.devicePairingCode.create({
          data: { codeHash: pepperHash(code), claimSecretHash: pepperHash(claimSecret), deviceInfo: device as object, requestIp: ip, expiresAt },
        });
        return {
          pairingId: row.id,
          code,
          claimSecret,
          expiresAt,
          pairUrl: `${env().ADMIN_PUBLIC_URL}/screens/pair?code=${encodeURIComponent(code)}`,
        };
      } catch (e) {
        if ((e as { code?: string }).code !== 'P2002') throw e; // retry on (astronomically rare) collision
      }
    }
    throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'PAIRING_UNAVAILABLE', 'Could not create a pairing code. Try again.');
  }

  private async loadForDevice(pairingId: string, claimSecret: string) {
    const row = await this.db.devicePairingCode.findUnique({ where: { id: pairingId }, include: { organization: { select: { name: true, settings: true } } } });
    if (!row || !safeEqual(row.claimSecretHash, pepperHash(claimSecret))) {
      throw new AppError(HttpStatus.NOT_FOUND, 'PAIRING_NOT_FOUND', 'Pairing request not found. Restart pairing on the screen.');
    }
    if (row.expiresAt < new Date() && (row.status === 'PENDING' || row.status === 'REGISTERED')) {
      await this.db.devicePairingCode.update({ where: { id: row.id }, data: { status: 'EXPIRED' } });
      row.status = 'EXPIRED';
    }
    return row;
  }

  /** Polled by the player. Reveals the organization name only after an admin registered the code. */
  async status(pairingId: string, claimSecret: string) {
    const row = await this.loadForDevice(pairingId, claimSecret);
    const reg = (row.registration ?? {}) as { name?: string };
    return {
      status: row.status,
      expiresAt: row.expiresAt,
      organizationName: row.status === 'REGISTERED' ? row.organization?.name : undefined,
      deviceName: row.status === 'REGISTERED' ? reg.name : undefined,
      consentRequired: row.organization?.settings?.requireDeviceConsent ?? true,
    };
  }

  /** Administrator binds a displayed code to their organization. */
  async register(auth: AuthContext, input: RegisterDeviceInput, ip?: string) {
    const code = normalizePairingCode(input.pairingCode);
    const row = await this.db.devicePairingCode.findUnique({ where: { codeHash: pepperHash(code) } });
    const invalid = new AppError(HttpStatus.NOT_FOUND, 'PAIRING_CODE_INVALID', 'This pairing code is invalid, expired or already used. Check the code shown on the screen.');
    if (!row || row.status !== 'PENDING') throw invalid;
    if (row.expiresAt < new Date()) {
      await this.db.devicePairingCode.update({ where: { id: row.id }, data: { status: 'EXPIRED' } });
      throw invalid;
    }
    await this.billing.assertCanAddScreen(auth.organizationId);
    const { pairingCode: _omit, ...registration } = input;
    const updated = await this.db.devicePairingCode.updateMany({
      where: { id: row.id, status: 'PENDING' },
      data: { status: 'REGISTERED', organizationId: auth.organizationId, registeredById: auth.userId, registeredAt: new Date(), registration: registration as object },
    });
    if (!updated.count) throw invalid;
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'device.pairing_registered', resourceType: 'pairing', resourceId: row.id, ip, metadata: { name: input.name } });
    return { pairingId: row.id, status: 'AWAITING_DEVICE_APPROVAL' as const, expiresAt: row.expiresAt };
  }

  /** Admin polls this to see when the device approved. */
  async adminStatus(auth: AuthContext, pairingId: string) {
    const row = await this.db.devicePairingCode.findFirst({ where: { id: pairingId, organizationId: auth.organizationId } });
    if (!row) throw new AppError(HttpStatus.NOT_FOUND, 'PAIRING_NOT_FOUND', 'Pairing request not found.');
    return { status: row.expiresAt < new Date() && row.status === 'REGISTERED' ? 'EXPIRED' : row.status, deviceId: row.deviceId, expiresAt: row.expiresAt };
  }

  /** On-device approval (or rejection). Creates the device and returns its credential once. */
  async claim(pairingId: string, claimSecret: string, approve: boolean, ip?: string) {
    const row = await this.loadForDevice(pairingId, claimSecret);
    if (row.status !== 'REGISTERED' || !row.organizationId) {
      throw new AppError(HttpStatus.CONFLICT, 'PAIRING_NOT_READY', row.status === 'EXPIRED' ? 'This pairing code expired. A new code will be shown.' : 'This screen has not been registered by an administrator yet.');
    }
    if (!approve) {
      await this.db.devicePairingCode.update({ where: { id: row.id }, data: { status: 'REJECTED', consumedAt: new Date() } });
      await this.audit.record({ organizationId: row.organizationId, actorType: 'DEVICE', action: 'device.pairing_rejected', resourceType: 'pairing', resourceId: row.id, ip });
      return { status: 'REJECTED' as const };
    }
    await this.billing.assertCanAddScreen(row.organizationId);
    const info = row.deviceInfo as DeviceInfo;
    const reg = (row.registration ?? {}) as { name: string; country?: string; city?: string; locationLabel?: string; latitude?: number; longitude?: number };
    const token = `scd_${randomToken(32)}`;
    const organizationId = row.organizationId;
    const result = await this.db.$transaction(async (tx) => {
      const consumed = await tx.devicePairingCode.updateMany({ where: { id: row.id, status: 'REGISTERED' }, data: { status: 'CLAIMED', consumedAt: new Date() } });
      if (consumed.count !== 1) throw new AppError(HttpStatus.CONFLICT, 'PAIRING_ALREADY_USED', 'This pairing code was already used.');
      const device = await tx.device.create({
        data: {
          organizationId,
          name: reg.name,
          country: reg.country,
          city: reg.city,
          locationLabel: reg.locationLabel,
          latitude: reg.latitude,
          longitude: reg.longitude,
          deviceType: info.deviceType,
          os: info.os,
          userAgent: info.userAgent?.slice(0, 512),
          playerVersion: info.playerVersion,
          softwareVersion: info.playerVersion,
          resolution: info.resolution,
          orientation: info.orientation ?? 'landscape',
          enrollmentMethod: row.method,
          approvedAt: new Date(),
          registeredById: row.registeredById,
        },
      });
      await tx.deviceLiveStatus.create({ data: { deviceId: device.id, organizationId } });
      await tx.deviceCredential.create({ data: { deviceId: device.id, tokenHash: pepperHash(token), prefix: token.slice(0, 10) } });
      if (info.capabilities) {
        await tx.deviceCapability.createMany({ data: Object.entries(info.capabilities).slice(0, 30).map(([key, supported]) => ({ deviceId: device.id, key: key.slice(0, 60), supported })) });
      }
      await tx.devicePairingCode.update({ where: { id: row.id }, data: { deviceId: device.id } });
      return device;
    });
    const screenCode = formatScreenCode(result.seq);
    await this.audit.record({ organizationId, actorType: 'DEVICE', actorId: result.id, actorLabel: screenCode, action: 'device.registered', resourceType: 'device', resourceId: result.id, ip });
    await this.notifications.notifyOrg(organizationId, { type: 'device.registered', severity: 'SUCCESS', title: `New screen paired: ${screenCode} ${result.name}`, data: { deviceId: result.id } });
    return { status: 'CLAIMED' as const, deviceId: result.id, screenCode, organizationId, deviceToken: token };
  }

  /**
   * "Preview on this computer" (one-click launcher only): an administrator creates up to
   * LOCAL_SCREEN_LIMIT player windows on the computer running ScreenCast. They are ordinary
   * screens named "This computer · Screen N"; existing ones are reused and get a fresh credential
   * (older credentials of that screen are revoked). Disabled unless LOCAL_SCREENS_ENABLED=true.
   */
  async createLocalScreens(auth: AuthContext, count: number, ip?: string) {
    if (!env().LOCAL_SCREENS_ENABLED) {
      throw new AppError(HttpStatus.FORBIDDEN, 'LOCAL_SCREENS_DISABLED', 'Preview on this computer is only available in the local one-click setup.');
    }
    const organizationId = auth.organizationId;
    const out: { deviceId: string; screenCode: string; name: string; organizationId: string; deviceToken: string }[] = [];
    for (let i = 1; i <= count; i++) {
      const name = `${LOCAL_SCREEN_PREFIX}${i}`;
      let device = await this.db.device.findFirst({ where: { organizationId, name, deletedAt: null } });
      if (!device) {
        await this.billing.assertCanAddScreen(organizationId);
        device = await this.db.device.create({
          data: { organizationId, name, locationLabel: 'This computer', deviceType: 'browser', os: 'Local preview', orientation: 'landscape', enrollmentMethod: 'MANAGED', approvedAt: new Date(), registeredById: auth.userId },
        });
        await this.db.deviceLiveStatus.create({ data: { deviceId: device.id, organizationId } });
        await this.audit.record({ organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'device.local_preview_created', resourceType: 'device', resourceId: device.id, ip, metadata: { name } });
      } else if (device.status !== 'ACTIVE') {
        await this.db.device.update({ where: { id: device.id }, data: { status: 'ACTIVE' } });
      }
      const token = `scd_${randomToken(32)}`;
      await this.db.deviceCredential.updateMany({ where: { deviceId: device.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.db.deviceCredential.create({ data: { deviceId: device.id, tokenHash: pepperHash(token), prefix: token.slice(0, 10) } });
      out.push({ deviceId: device.id, screenCode: formatScreenCode(device.seq), name, organizationId, deviceToken: token });
    }
    return { screens: out };
  }
}

export const LOCAL_SCREEN_LIMIT = 4;
export const LOCAL_SCREEN_PREFIX = 'This computer · Screen ';
