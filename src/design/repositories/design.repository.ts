import { Injectable } from '@nestjs/common';
import type { Design, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class DesignRepository {
  constructor(private readonly prisma: PrismaService) {}

  findManyByUser(userId: string): Promise<Design[]> {
    return this.prisma.design.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
    });
  }

  findByIdForUser(id: string, userId: string): Promise<Design | null> {
    return this.prisma.design.findFirst({
      where: { id, userId },
    });
  }

  create(data: {
    userId: string;
    name: string;
    kind: string;
    schemaVersion: number;
    graph: Prisma.InputJsonValue;
  }): Promise<Design> {
    return this.prisma.design.create({ data });
  }

  async updateForUser(
    id: string,
    userId: string,
    data: {
      name?: string;
      kind?: string;
      schemaVersion?: number;
      graph?: Prisma.InputJsonValue;
    },
  ): Promise<Design | null> {
    const existing = await this.findByIdForUser(id, userId);
    if (!existing) {
      return null;
    }

    return this.prisma.design.update({
      where: { id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.kind !== undefined && { kind: data.kind }),
        ...(data.schemaVersion !== undefined && {
          schemaVersion: data.schemaVersion,
        }),
        ...(data.graph !== undefined && { graph: data.graph }),
      },
    });
  }

  async deleteForUser(id: string, userId: string): Promise<boolean> {
    const existing = await this.findByIdForUser(id, userId);
    if (!existing) {
      return false;
    }
    await this.prisma.design.delete({ where: { id } });
    return true;
  }
}
