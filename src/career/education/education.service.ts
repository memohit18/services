import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCareerEducationDto } from './dto/create-career-education.dto';
import { UpdateCareerEducationDto } from './dto/update-career-education.dto';

function toDate(value?: string | null) {
  if (!value) return null;
  return new Date(value);
}

@Injectable()
export class CareerEducationService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string) {
    return this.prisma.careerEducation.findMany({
      where: { userId },
      orderBy: [{ sortOrder: 'asc' }, { endDate: 'desc' }],
    });
  }

  create(userId: string, dto: CreateCareerEducationDto) {
    return this.prisma.careerEducation.create({
      data: {
        userId,
        institution: dto.institution,
        degree: dto.degree,
        field: dto.field,
        startDate: toDate(dto.startDate),
        endDate: toDate(dto.endDate),
        grade: dto.grade,
        description: dto.description,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
  }

  async update(userId: string, id: string, dto: UpdateCareerEducationDto) {
    await this.requireOwned(userId, id);

    return this.prisma.careerEducation.update({
      where: { id },
      data: {
        ...(dto.institution !== undefined && {
          institution: dto.institution,
        }),
        ...(dto.degree !== undefined && { degree: dto.degree }),
        ...(dto.field !== undefined && { field: dto.field }),
        ...(dto.startDate !== undefined && {
          startDate: toDate(dto.startDate),
        }),
        ...(dto.endDate !== undefined && { endDate: toDate(dto.endDate) }),
        ...(dto.grade !== undefined && { grade: dto.grade }),
        ...(dto.description !== undefined && {
          description: dto.description,
        }),
        ...(dto.sortOrder !== undefined && { sortOrder: dto.sortOrder }),
      },
    });
  }

  async remove(userId: string, id: string) {
    await this.requireOwned(userId, id);
    await this.prisma.careerEducation.delete({ where: { id } });
    return { id };
  }

  private async requireOwned(userId: string, id: string) {
    const existing = await this.prisma.careerEducation.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Career education not found');
    }
  }
}
