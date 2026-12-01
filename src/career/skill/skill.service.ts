import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCareerSkillDto } from './dto/create-career-skill.dto';
import { UpdateCareerSkillDto } from './dto/update-career-skill.dto';

function toDate(value?: string | null) {
  if (!value) return null;
  return new Date(value);
}

@Injectable()
export class CareerSkillService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string) {
    return this.prisma.careerSkill.findMany({
      where: { userId },
      orderBy: [{ name: 'asc' }],
    });
  }

  async create(userId: string, dto: CreateCareerSkillDto) {
    try {
      return await this.prisma.careerSkill.create({
        data: {
          userId,
          name: dto.name.trim(),
          category: dto.category,
          proficiency: dto.proficiency,
          yearsUsed: dto.yearsUsed,
          lastUsedAt: toDate(dto.lastUsedAt),
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Skill already exists for this user');
      }
      throw error;
    }
  }

  async update(userId: string, id: string, dto: UpdateCareerSkillDto) {
    await this.requireOwned(userId, id);

    try {
      return await this.prisma.careerSkill.update({
        where: { id },
        data: {
          ...(dto.name !== undefined && { name: dto.name.trim() }),
          ...(dto.category !== undefined && { category: dto.category }),
          ...(dto.proficiency !== undefined && {
            proficiency: dto.proficiency,
          }),
          ...(dto.yearsUsed !== undefined && { yearsUsed: dto.yearsUsed }),
          ...(dto.lastUsedAt !== undefined && {
            lastUsedAt: toDate(dto.lastUsedAt),
          }),
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Skill already exists for this user');
      }
      throw error;
    }
  }

  async remove(userId: string, id: string) {
    await this.requireOwned(userId, id);
    await this.prisma.careerSkill.delete({ where: { id } });
    return { id };
  }

  private async requireOwned(userId: string, id: string) {
    const existing = await this.prisma.careerSkill.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Career skill not found');
    }
  }
}
