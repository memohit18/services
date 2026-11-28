import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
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

  async getById(id: string) {
    const row = await this.permissions.findById(id);
    if (!row) {
      throw new NotFoundException('Permission record not found');
    }
    return toUserPermissionView(row);
  }

  async create(actorUserId: string, dto: CreatePermissionDto) {
    const targetUserId = dto.userId?.trim() || actorUserId;
    const existing = await this.permissions.findByUserId(targetUserId);
    if (existing) {
      throw new ConflictException(
        'Permission record already exists for this user. Use PATCH to update.',
      );
    }

    const row = await this.permissions.create({
      userId: targetUserId,
      permissions: toPermissionsJson(dto.permissions ?? []),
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
