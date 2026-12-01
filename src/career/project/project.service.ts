import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCareerProjectDto } from './dto/create-career-project.dto';
import { UpdateCareerProjectDto } from './dto/update-career-project.dto';

@Injectable()
export class CareerProjectService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string) {
    return this.prisma.careerProject.findMany({
      where: { userId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
  }

  create(userId: string, dto: CreateCareerProjectDto) {
    return this.prisma.careerProject.create({
      data: {
        userId,
        name: dto.name,
        description: dto.description,
        technologies: dto.technologies ?? undefined,
        achievements: dto.achievements ?? undefined,
        githubUrl: dto.githubUrl ?? null,
        liveUrl: dto.liveUrl ?? null,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
  }

  async update(userId: string, id: string, dto: UpdateCareerProjectDto) {
    await this.requireOwned(userId, id);

    return this.prisma.careerProject.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.description !== undefined && {
          description: dto.description,
        }),
        ...(dto.technologies !== undefined && {
          technologies: dto.technologies,
        }),
        ...(dto.achievements !== undefined && {
          achievements: dto.achievements,
        }),
        ...(dto.githubUrl !== undefined && {
          githubUrl: dto.githubUrl ?? null,
        }),
        ...(dto.liveUrl !== undefined && { liveUrl: dto.liveUrl ?? null }),
        ...(dto.sortOrder !== undefined && { sortOrder: dto.sortOrder }),
      },
    });
  }

  async remove(userId: string, id: string) {
    await this.requireOwned(userId, id);
    await this.prisma.careerProject.delete({ where: { id } });
    return { id };
  }

  private async requireOwned(userId: string, id: string) {
    const existing = await this.prisma.careerProject.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Career project not found');
    }
  }
}
