import { Injectable, NotFoundException } from '@nestjs/common';
import { CreatePermissionDto } from './dto/create-permission.dto';
import { UpdatePermissionDto } from './dto/update-permission.dto';
import {
  toPermissionsJson,
  toUserPermissionView,
} from './mapper/permission.mapper';
import { PermissionRepository } from './repositories/permission.repository';

@Injectable()
export class PermissionsService {
  constructor(private readonly permissions: PermissionRepository) {}

  async list() {
    const rows = await this.permissions.findAll();
    return rows.map(toUserPermissionView);
  }

  async getMine(userId: string) {
    const row = await this.permissions.findByUserId(userId);
    return row ? toUserPermissionView(row) : null;
  }

  async getById(id: string) {
    const row = await this.permissions.findById(id);
    if (!row) {
      throw new NotFoundException('Permission record not found');
    }
    return toUserPermissionView(row);
  }

  /**
   * Upsert the caller's (or optional target) permission record.
   * POST is the primary write path for workspace layout + theme prefs.
   */
  async create(actorUserId: string, dto: CreatePermissionDto) {
    const targetUserId = dto.userId?.trim() || actorUserId;
    const existing = await this.permissions.findByUserId(targetUserId);
    const permissions = toPermissionsJson(dto.permissions ?? []);

    if (existing) {
      const row = await this.permissions.update(existing.id, { permissions });
      return toUserPermissionView(row);
    }

    const row = await this.permissions.create({
      userId: targetUserId,
      permissions,
    });

    return toUserPermissionView(row);
  }

  async update(id: string, dto: UpdatePermissionDto) {
    const existing = await this.permissions.findById(id);
    if (!existing) {
      throw new NotFoundException('Permission record not found');
    }

    const row = await this.permissions.update(id, {
      permissions: toPermissionsJson(dto.permissions ?? []),
    });

    return toUserPermissionView(row);
  }
}
