import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { R2StorageService } from '../../fitforge/media/uploads/services/r2-storage.service';
import { UploadsService } from '../../fitforge/media/uploads/services/uploads.service';
import { UploadResumeDto } from './dto/upload-resume.dto';
import { ResumeParserService } from './parser.service';

@Injectable()
export class ResumeService {
  private readonly logger = new Logger(ResumeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly r2: R2StorageService,
    private readonly parser: ResumeParserService,
    private readonly uploads: UploadsService,
  ) {}

  async upload(userId: string, file: Express.Multer.File, dto: UploadResumeDto) {
    this.parser.assertSupportedFile(file);

    const originalName = file.originalname || 'cv.pdf';
    const withPdfExt = originalName.toLowerCase().endsWith('.pdf')
      ? originalName
      : `${originalName}.pdf`;
    const safeName = withPdfExt.replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileKey = `uploads/${userId}/resumes/${randomUUID()}-${safeName}`;
    const contentType = 'application/pdf';

    // Keep previous CVs until the new object is stored, then replace them.
    // Only resume rows / resume object keys — never profile images or other uploads.
    const uploaded = await this.r2.putObject(fileKey, file.buffer, contentType);
    return this.persistResumeAfterStorage({
      userId,
      title: dto.title?.trim() || safeName,
      fileUrl: uploaded.url,
      fileKey: uploaded.key,
      file,
    });
  }

  /**
   * Prefer this path: client chunked-uploads PDF to R2, then we ingest + parse.
   */
  async ingestFromChunkedUpload(
    userId: string,
    params: { uploadId: string; title?: string },
  ) {
    const pending = await this.uploads.consumeCompletedUpload(
      userId,
      params.uploadId,
    );
    if (pending.purpose && pending.purpose !== 'resume') {
      throw new BadRequestException(
        'This upload was not created for resume ingest',
      );
    }
    const resumePrefix = `uploads/${userId}/resumes/`;
    if (!pending.key.startsWith(resumePrefix)) {
      throw new BadRequestException('Invalid resume object key');
    }
    if (pending.mimeType !== 'application/pdf') {
      throw new BadRequestException('Resume must be a PDF');
    }

    const buffer = await this.r2.getObjectBuffer(pending.key);
    const file = {
      buffer,
      mimetype: 'application/pdf',
      originalname: pending.fileName,
      size: buffer.length,
    } as Express.Multer.File;
    this.parser.assertSupportedFile(file);

    return this.persistResumeAfterStorage({
      userId,
      title: params.title?.trim() || pending.fileName,
      fileUrl: pending.fileUrl,
      fileKey: pending.key,
      file,
    });
  }

  private async persistResumeAfterStorage(params: {
    userId: string;
    title: string;
    fileUrl: string;
    fileKey: string;
    file: Express.Multer.File;
  }) {
    const { userId, title, fileUrl, fileKey, file } = params;
    const resumePrefix = `uploads/${userId}/resumes/`;
    const existingResumes = await this.prisma.resume.findMany({
      where: { userId },
      select: { id: true, fileKey: true },
    });

    // Persist first so the resume exists even if AI parse fails.
    let resume = await this.prisma.resume.create({
      data: {
        userId,
        title,
        fileUrl,
        fileKey,
        version: 1,
        isDefault: true,
      },
    });

    if (existingResumes.length > 0) {
      await this.prisma.resume.deleteMany({
        where: {
          userId,
          id: { in: existingResumes.map((entry) => entry.id) },
        },
      });

      await Promise.all(
        existingResumes.map(async (entry) => {
          // Safety: only delete objects under this user's resumes/ folder.
          if (!entry.fileKey?.startsWith(resumePrefix)) {
            this.logger.warn(
              `Skipped R2 delete for non-resume key on CV replace: ${entry.fileKey}`,
            );
            return;
          }
          try {
            await this.r2.deleteObject(entry.fileKey);
          } catch (error) {
            this.logger.warn(
              `Best-effort R2 delete failed for replaced CV ${entry.fileKey}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }),
      );
    }

    try {
      const text = await this.parser.extractText(file);
      const parsed = await this.parser.parseResumeText(text);
      resume = await this.prisma.resume.update({
        where: { id: resume.id },
        data: {
          parsedSkills: parsed.skills as unknown as Prisma.InputJsonValue,
          parsedExperience:
            parsed.experience as unknown as Prisma.InputJsonValue,
          parsedEducation:
            parsed.education as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      this.logger.warn(
        `Resume AI parse skipped for ${resume.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return {
      resumeId: resume.id,
      title: resume.title,
      version: resume.version,
      isDefault: resume.isDefault,
      fileUrl: resume.fileUrl,
      replaced: existingResumes.length > 0,
      parsed: {
        skills: resume.parsedSkills,
        experience: resume.parsedExperience,
        education: resume.parsedEducation,
      },
    };
  }

  async list(userId: string) {
    return this.prisma.resume.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { version: 'desc' }],
      select: {
        id: true,
        title: true,
        fileUrl: true,
        version: true,
        isDefault: true,
        parsedSkills: true,
        parsedExperience: true,
        parsedEducation: true,
        createdAt: true,
      },
    });
  }

  async remove(userId: string, resumeId: string) {
    const resume = await this.prisma.resume.findFirst({
      where: { id: resumeId, userId },
    });
    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    const resumePrefix = `uploads/${userId}/resumes/`;
    if (resume.fileKey?.startsWith(resumePrefix)) {
      try {
        await this.r2.deleteObject(resume.fileKey);
      } catch (error) {
        this.logger.warn(
          `Best-effort R2 delete failed for ${resume.fileKey}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    } else if (resume.fileKey) {
      this.logger.warn(
        `Skipped R2 delete for non-resume key on CV remove: ${resume.fileKey}`,
      );
    }

    await this.prisma.resume.delete({ where: { id: resume.id } });

    if (resume.isDefault) {
      const next = await this.prisma.resume.findFirst({
        where: { userId },
        orderBy: { version: 'desc' },
      });
      if (next) {
        await this.prisma.resume.update({
          where: { id: next.id },
          data: { isDefault: true },
        });
      }
    }

    return { resumeId: resume.id };
  }

  async setDefault(userId: string, resumeId: string) {
    const resume = await this.prisma.resume.findFirst({
      where: { id: resumeId, userId },
    });
    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    await this.prisma.$transaction([
      this.prisma.resume.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      }),
      this.prisma.resume.update({
        where: { id: resume.id },
        data: { isDefault: true },
      }),
    ]);

    return this.prisma.resume.findUniqueOrThrow({ where: { id: resume.id } });
  }
}
