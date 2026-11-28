import { Injectable } from '@nestjs/common';
import type { Prisma, UserPermission } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class PermissionRepository {
  constructor(private readonly prisma: PrismaService) {}

  findAll(): Promise<UserPermission[]> {
    return this.prisma.userPermission.findMany({
      orderBy: { updatedAt: 'desc' },
    });
  }

  findById(id: string): Promise<UserPermission | null> {
    return this.prisma.userPermission.findUnique({ where: { id } });
  }

  findByUserId(userId: string): Promise<UserPermission | null> {
    return this.prisma.userPermission.findUnique({ where: { userId } });
  }

  create(data: {
    userId: string;
    permissions: Prisma.InputJsonValue;
  }): Promise<UserPermission> {
    return this.prisma.userPermission.create({ data });
  }

  update(
    id: string,
    data: { permissions: Prisma.InputJsonValue },
  ): Promise<UserPermission> {
    return this.prisma.userPermission.update({
      where: { id },
      data,
    });
  }
}
