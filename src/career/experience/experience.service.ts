import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCareerExperienceDto } from './dto/create-career-experience.dto';
import { UpdateCareerExperienceDto } from './dto/update-career-experience.dto';

function toDate(value?: string | null) {
  if (!value) return null;
  return new Date(value);
}

@Injectable()
export class CareerExperienceService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string) {
    return this.prisma.careerExperience.findMany({
      where: { userId },
      orderBy: [{ sortOrder: 'asc' }, { startDate: 'desc' }],
    });
  }

  async create(userId: string, dto: CreateCareerExperienceDto) {
    return this.prisma.careerExperience.create({
      data: {
        userId,
        company: dto.company,
        title: dto.title,
        employmentType: dto.employmentType,
        location: dto.location,
        startDate: toDate(dto.startDate),
        endDate: dto.isCurrent ? null : toDate(dto.endDate),
        isCurrent: dto.isCurrent ?? false,
        description: dto.description,
        achievements: dto.achievements ?? undefined,
        technologies: dto.technologies ?? undefined,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
  }

  async update(userId: string, id: string, dto: UpdateCareerExperienceDto) {
    await this.requireOwned(userId, id);

    const clearEndDate = dto.isCurrent === true;

    return this.prisma.careerExperience.update({
      where: { id },
      data: {
        ...(dto.company !== undefined && { company: dto.company }),
        ...(dto.title !== undefined && { title: dto.title }),
        ...(dto.employmentType !== undefined && {
          employmentType: dto.employmentType,
        }),
        ...(dto.location !== undefined && { location: dto.location }),
        ...(dto.startDate !== undefined && {
          startDate: toDate(dto.startDate),
        }),
        ...(dto.isCurrent !== undefined && { isCurrent: dto.isCurrent }),
        ...(clearEndDate
          ? { endDate: null }
          : dto.endDate !== undefined
            ? { endDate: toDate(dto.endDate) }
            : {}),
        ...(dto.description !== undefined && {
          description: dto.description,
        }),
        ...(dto.achievements !== undefined && {
          achievements: dto.achievements,
        }),
        ...(dto.technologies !== undefined && {
          technologies: dto.technologies,
        }),
        ...(dto.sortOrder !== undefined && { sortOrder: dto.sortOrder }),
      },
    });
  }

  async remove(userId: string, id: string) {
    await this.requireOwned(userId, id);
    await this.prisma.careerExperience.delete({ where: { id } });
    return { id };
  }

  private async requireOwned(userId: string, id: string) {
    const existing = await this.prisma.careerExperience.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Career experience not found');
    }
  }
}
