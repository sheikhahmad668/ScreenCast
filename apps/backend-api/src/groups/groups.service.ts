import { HttpStatus, Injectable } from '@nestjs/common';
import { PERMISSIONS, RT, type BulkDevicesInput, type GroupInput } from '@screencast/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { AppError, notFound } from '../common/errors';
import { AuditService } from '../audit/audit.service';
import { CommandDispatcher } from '../realtime/dispatcher.service';
import { DeviceHub } from '../realtime/device-hub.service';
import { AdminEvents } from '../realtime/admin-events.service';
import { BroadcastsService, LIVE_TARGET_STATES } from '../broadcasts/broadcasts.service';
import type { AuthContext } from '../auth/auth.types';

/** Screen groups (nested: country > city > building > floor ...), tags, and bulk screen actions. */
@Injectable()
export class GroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly dispatcher: CommandDispatcher,
    private readonly hub: DeviceHub,
    private readonly events: AdminEvents,
    private readonly broadcasts: BroadcastsService,
  ) {}

  private get db() {
    return this.prisma.client;
  }

  // ── groups ──
  async listGroups(organizationId: string) {
    const groups = await this.db.deviceGroup.findMany({ where: { organizationId, deletedAt: null }, orderBy: { name: 'asc' }, include: { _count: { select: { members: true } } } });
    // Screens in the group or any sub-group (what a broadcast to the group would reach).
    const totals = await this.db.$queryRaw<{ id: string; screens: number }[]>`
      WITH RECURSIVE tree AS (
        SELECT id AS root, id FROM device_groups WHERE organization_id = ${organizationId}::uuid AND deleted_at IS NULL
        UNION ALL
        SELECT t.root, c.id FROM device_groups c JOIN tree t ON c.parent_id = t.id WHERE c.deleted_at IS NULL
      )
      SELECT tree.root AS id, COUNT(DISTINCT m.device_id)::int AS screens
      FROM tree JOIN device_group_members m ON m.group_id = tree.id
      JOIN devices d ON d.id = m.device_id AND d.deleted_at IS NULL
      GROUP BY tree.root`;
    const total = new Map(totals.map((t) => [t.id, t.screens]));
    return groups.map((g) => ({ id: g.id, name: g.name, kind: g.kind, parentId: g.parentId, description: g.description, directScreens: g._count.members, totalScreens: total.get(g.id) ?? 0, createdAt: g.createdAt }));
  }

  private async assertGroup(organizationId: string, id: string) {
    const g = await this.db.deviceGroup.findFirst({ where: { id, organizationId, deletedAt: null } });
    if (!g) throw notFound('Group');
    return g;
  }

  /** All ids in the subtree rooted at `id` (including itself). */
  async subtree(organizationId: string, ids: string[]) {
    if (!ids.length) return [];
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE tree AS (
        SELECT id FROM device_groups WHERE id = ANY(${ids}::uuid[]) AND organization_id = ${organizationId}::uuid AND deleted_at IS NULL
        UNION
        SELECT c.id FROM device_groups c JOIN tree t ON c.parent_id = t.id WHERE c.deleted_at IS NULL
      ) SELECT id FROM tree`;
    return rows.map((r) => r.id);
  }

  async createGroup(auth: AuthContext, input: GroupInput) {
    if (input.parentId) await this.assertGroup(auth.organizationId, input.parentId);
    const g = await this.db.deviceGroup.create({ data: { organizationId: auth.organizationId, name: input.name, kind: input.kind, parentId: input.parentId ?? null, description: input.description } });
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'group.create', resourceType: 'group', resourceId: g.id, metadata: { name: g.name } });
    return g;
  }

  async updateGroup(auth: AuthContext, id: string, input: Partial<GroupInput>) {
    await this.assertGroup(auth.organizationId, id);
    if (input.parentId) {
      await this.assertGroup(auth.organizationId, input.parentId);
      const below = await this.subtree(auth.organizationId, [id]);
      if (below.includes(input.parentId)) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'GROUP_CYCLE', 'A group cannot be moved inside itself or one of its sub-groups.');
    }
    const g = await this.db.deviceGroup.update({ where: { id }, data: { name: input.name, kind: input.kind, description: input.description, parentId: input.parentId === undefined ? undefined : input.parentId } });
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'group.update', resourceType: 'group', resourceId: id });
    return g;
  }

  /** Deletes a group and its sub-groups. Screens are not deleted, only their memberships. */
  async deleteGroup(auth: AuthContext, id: string) {
    await this.assertGroup(auth.organizationId, id);
    const ids = await this.subtree(auth.organizationId, [id]);
    await this.db.$transaction([
      this.db.deviceGroupMember.deleteMany({ where: { groupId: { in: ids } } }),
      this.db.deviceGroup.updateMany({ where: { id: { in: ids } }, data: { deletedAt: new Date() } }),
    ]);
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'group.delete', resourceType: 'group', resourceId: id, metadata: { groupsRemoved: ids.length } });
    return { deleted: ids.length };
  }

  // ── tags ──
  async listTags(organizationId: string) {
    const tags = await this.db.deviceTag.findMany({ where: { organizationId }, orderBy: { name: 'asc' }, include: { _count: { select: { assignments: true } } } });
    return tags.map((t) => ({ id: t.id, name: t.name, color: t.color, screens: t._count.assignments }));
  }

  async createTag(auth: AuthContext, input: { name: string; color?: string }) {
    const exists = await this.db.deviceTag.findUnique({ where: { organizationId_name: { organizationId: auth.organizationId, name: input.name } } });
    if (exists) throw new AppError(HttpStatus.CONFLICT, 'TAG_EXISTS', 'A tag with this name already exists.');
    const t = await this.db.deviceTag.create({ data: { organizationId: auth.organizationId, name: input.name, color: input.color } });
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'tag.create', resourceType: 'tag', resourceId: t.id, metadata: { name: t.name } });
    return t;
  }

  async deleteTag(auth: AuthContext, id: string) {
    const t = await this.db.deviceTag.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!t) throw notFound('Tag');
    await this.db.deviceTag.delete({ where: { id } });
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: 'tag.delete', resourceType: 'tag', resourceId: id });
    return { deleted: true };
  }

  // ── bulk ──
  async bulk(auth: AuthContext, input: BulkDevicesInput) {
    const need = {
      ADD_TO_GROUP: PERMISSIONS.GROUPS_MANAGE,
      REMOVE_FROM_GROUP: PERMISSIONS.GROUPS_MANAGE,
      ADD_TAG: PERMISSIONS.DEVICES_MANAGE,
      REMOVE_TAG: PERMISSIONS.DEVICES_MANAGE,
      DEACTIVATE: PERMISSIONS.DEVICES_MANAGE,
      ACTIVATE: PERMISSIONS.DEVICES_MANAGE,
      STOP: PERMISSIONS.BROADCASTS_CONTROL,
      MUTE: PERMISSIONS.BROADCASTS_CONTROL,
      UNMUTE: PERMISSIONS.BROADCASTS_CONTROL,
    }[input.action];
    if (!auth.permissions.has(need)) throw new AppError(HttpStatus.FORBIDDEN, 'INSUFFICIENT_PERMISSIONS', 'Your role does not allow this action.', { missing: [need] });

    // Only screens of the caller's organization are ever touched; foreign ids are silently dropped.
    const rows = await this.db.device.findMany({ where: { id: { in: input.deviceIds }, organizationId: auth.organizationId, deletedAt: null, status: { not: 'REVOKED' } }, select: { id: true } });
    const ids = rows.map((r) => r.id);
    let affected = 0;
    switch (input.action) {
      case 'ADD_TO_GROUP':
      case 'REMOVE_FROM_GROUP': {
        if (!input.groupId) throw new AppError(HttpStatus.BAD_REQUEST, 'GROUP_REQUIRED', 'Choose a group.');
        await this.assertGroup(auth.organizationId, input.groupId);
        affected =
          input.action === 'ADD_TO_GROUP'
            ? (await this.db.deviceGroupMember.createMany({ data: ids.map((deviceId) => ({ groupId: input.groupId!, deviceId })), skipDuplicates: true })).count
            : (await this.db.deviceGroupMember.deleteMany({ where: { groupId: input.groupId, deviceId: { in: ids } } })).count;
        break;
      }
      case 'ADD_TAG':
      case 'REMOVE_TAG': {
        if (!input.tagId) throw new AppError(HttpStatus.BAD_REQUEST, 'TAG_REQUIRED', 'Choose a tag.');
        const tag = await this.db.deviceTag.findFirst({ where: { id: input.tagId, organizationId: auth.organizationId } });
        if (!tag) throw notFound('Tag');
        affected =
          input.action === 'ADD_TAG'
            ? (await this.db.deviceTagAssignment.createMany({ data: ids.map((deviceId) => ({ tagId: tag.id, deviceId })), skipDuplicates: true })).count
            : (await this.db.deviceTagAssignment.deleteMany({ where: { tagId: tag.id, deviceId: { in: ids } } })).count;
        break;
      }
      case 'DEACTIVATE': {
        affected = (await this.db.device.updateMany({ where: { id: { in: ids }, status: 'ACTIVE' }, data: { status: 'DEACTIVATED' } })).count;
        await this.stopScreens(auth, ids, 'Screen deactivated');
        for (const id of ids) this.hub.disconnect(id);
        break;
      }
      case 'ACTIVATE':
        affected = (await this.db.device.updateMany({ where: { id: { in: ids }, status: 'DEACTIVATED' }, data: { status: 'ACTIVE' } })).count;
        break;
      case 'STOP':
        affected = await this.stopScreens(auth, ids, 'Stopped by administrator');
        break;
      case 'MUTE':
      case 'UNMUTE': {
        const res = await this.dispatcher.issue({ organizationId: auth.organizationId, type: 'SET_VOLUME', scope: 'DEVICE', deviceIds: ids, payload: { volume: input.action === 'MUTE' ? 0 : 60, reason: input.action === 'MUTE' ? 'Muted by administrator' : 'Unmuted by administrator' }, issuedById: auth.userId });
        affected = res.sent;
        break;
      }
    }
    await this.audit.record({ organizationId: auth.organizationId, actorType: 'USER', actorId: auth.userId, actorLabel: auth.email, action: `device.bulk_${input.action.toLowerCase()}`, resourceType: 'device', metadata: { requested: input.deviceIds.length, matched: ids.length, affected, groupId: input.groupId, tagId: input.tagId } });
    this.events.emitToOrg(auth.organizationId, RT.DEVICE_STATUS, { bulk: true });
    return { requested: input.deviceIds.length, matched: ids.length, affected, ignored: input.deviceIds.length - ids.length };
  }

  /** Stops whatever the screens are showing and takes them out of running broadcasts. */
  private async stopScreens(auth: AuthContext, ids: string[], reason: string) {
    if (!ids.length) return 0;
    const live = await this.db.broadcastTarget.findMany({ where: { deviceId: { in: ids }, state: { in: LIVE_TARGET_STATES }, broadcast: { status: { in: ['ACTIVE', 'PAUSED'] } } }, select: { id: true, broadcastId: true } });
    const res = await this.dispatcher.issue({ organizationId: auth.organizationId, type: 'STOP', scope: 'DEVICE', deviceIds: ids, payload: { reason }, issuedById: auth.userId });
    if (live.length) {
      await this.db.broadcastTarget.updateMany({ where: { id: { in: live.map((l) => l.id) } }, data: { state: 'REMOVED', lastError: reason } });
      for (const bid of new Set(live.map((l) => l.broadcastId))) {
        await this.broadcasts.checkCompletion(bid);
        this.events.emitToOrg(auth.organizationId, RT.BROADCAST_UPDATE, { broadcastId: bid });
      }
    }
    return res.sent;
  }
}
