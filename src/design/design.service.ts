import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { CreateDesignDto } from './dto/create-design.dto';
import { UpdateDesignDto } from './dto/update-design.dto';
import {
  emptyDesignGraph,
  toDesignDocumentView,
  toDesignListItemView,
} from './mapper/design.mapper';
import { DesignRepository } from './repositories/design.repository';

const DESIGN_SCHEMA_VERSION = 1;

@Injectable()
export class DesignService {
  constructor(private readonly designs: DesignRepository) {}

  async list(userId: string) {
    const rows = await this.designs.findManyByUser(userId);
    return rows.map(toDesignListItemView);
  }

  async getById(userId: string, id: string) {
    const row = await this.designs.findByIdForUser(id, userId);
    if (!row) {
      throw new NotFoundException('Design not found');
    }
    return toDesignDocumentView(row);
  }

  async create(userId: string, dto: CreateDesignDto) {
    const row = await this.designs.create({
      userId,
      name: dto.name?.trim() || 'Untitled design',
      kind: dto.kind ?? 'HLD',
      schemaVersion: DESIGN_SCHEMA_VERSION,
      graph: emptyDesignGraph(),
    });
    return toDesignDocumentView(row);
  }

  async update(userId: string, id: string, dto: UpdateDesignDto) {
    const existing = await this.designs.findByIdForUser(id, userId);
    if (!existing) {
      throw new NotFoundException('Design not found');
    }

    let nextGraph: Prisma.InputJsonValue | undefined;
    if (dto.graph) {
      const current = toDesignDocumentView(existing).graph;
      nextGraph = {
        nodes: dto.graph.nodes ?? current.nodes,
        edges: dto.graph.edges ?? current.edges,
        viewport: dto.graph.viewport ?? current.viewport,
      } as Prisma.InputJsonValue;
    }

    const updated = await this.designs.updateForUser(id, userId, {
      ...(dto.name !== undefined && { name: dto.name.trim() || existing.name }),
      ...(dto.kind !== undefined && { kind: dto.kind }),
      schemaVersion: DESIGN_SCHEMA_VERSION,
      ...(nextGraph !== undefined && { graph: nextGraph }),
    });

    if (!updated) {
      throw new NotFoundException('Design not found');
    }

    return toDesignDocumentView(updated);
  }

  async remove(userId: string, id: string) {
    const ok = await this.designs.deleteForUser(id, userId);
    if (!ok) {
      throw new NotFoundException('Design not found');
    }
    return { id };
  }
}
