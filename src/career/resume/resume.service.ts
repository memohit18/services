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
import { EnhanceResumeDto } from './dto/enhance-resume.dto';
import { ExportEnhancedResumeDto } from './dto/export-enhanced-resume.dto';
import { UploadResumeDto } from './dto/upload-resume.dto';
import { ResumeParserService } from './parser.service';
import { validateAtsResume } from './resume-ats';
import {
  EnhancedResumeSchema,
  type EnhancedResumePayload,
} from './resume-enhance.schema';
import { generateResumePdf } from './resume-pdf.generator';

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

  /**
   * LLM draft only — no PDF/R2 work. Lets the UI preview before export.
   */
  async previewEnhance(
    userId: string,
    resumeId: string,
    dto: EnhanceResumeDto,
  ) {
    const draft = await this.buildEnhancedDraft(userId, resumeId, dto.context);
    const ats = validateAtsResume(draft);
    return {
      resumeId,
      draft,
      ats,
    };
  }

  /**
   * Export an already-previewed / edited ATS draft as PDF (replaces prior CVs).
   */
  async exportEnhancedDraft(
    userId: string,
    resumeId: string,
    dto: ExportEnhancedResumeDto,
  ) {
    const base = await this.prisma.resume.findFirst({
      where: { id: resumeId, userId },
      select: { id: true, title: true },
    });
    if (!base) {
      throw new NotFoundException('Resume not found');
    }

    const parsed = EnhancedResumeSchema.safeParse(dto.draft);
    if (!parsed.success) {
      throw new BadRequestException('Invalid resume draft for export');
    }
    const enhanced = parsed.data;
    const ats = validateAtsResume(enhanced);
    if (!ats.ready) {
      throw new BadRequestException(
        `Draft is not ATS-ready: ${ats.checks
          .filter((c) => c.severity === 'error' && !c.pass)
          .map((c) => c.message)
          .join('; ')}`,
      );
    }

    return this.persistEnhancedPdf(userId, base.title, enhanced, dto.title, ats);
  }

  /** @deprecated Prefer preview + export. Kept for one-shot callers. */
  async enhanceAndExport(
    userId: string,
    resumeId: string,
    dto: EnhanceResumeDto,
  ) {
    const draft = await this.buildEnhancedDraft(userId, resumeId, dto.context);
    const base = await this.prisma.resume.findFirst({
      where: { id: resumeId, userId },
      select: { title: true },
    });
    const ats = validateAtsResume(draft);
    const exported = await this.persistEnhancedPdf(
      userId,
      base?.title || 'CV',
      draft,
      dto.title,
      ats,
    );
    return { ...exported, ats };
  }

  private async buildEnhancedDraft(
    userId: string,
    resumeId: string,
    contextRaw: string,
  ): Promise<EnhancedResumePayload> {
    const resume = await this.prisma.resume.findFirst({
      where: { id: resumeId, userId },
    });
    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    const context = contextRaw?.trim();
    if (!context) {
      throw new BadRequestException('Context is required');
    }

    let currentParsed = {
      skills: resume.parsedSkills,
      experience: resume.parsedExperience,
      education: resume.parsedEducation,
    };

    const hasParsed =
      (Array.isArray(resume.parsedSkills) && resume.parsedSkills.length > 0) ||
      (Array.isArray(resume.parsedExperience) &&
        resume.parsedExperience.length > 0) ||
      (Array.isArray(resume.parsedEducation) &&
        resume.parsedEducation.length > 0);

    if (!hasParsed && resume.fileKey) {
      try {
        const buffer = await this.r2.getObjectBuffer(resume.fileKey);
        const file = {
          buffer,
          mimetype: 'application/pdf',
          originalname: `${resume.title || 'cv'}.pdf`,
          size: buffer.length,
        } as Express.Multer.File;
        const text = await this.parser.extractText(file);
        const parsed = await this.parser.parseResumeText(text);
        currentParsed = {
          skills: parsed.skills,
          experience: parsed.experience,
          education: parsed.education,
        };
      } catch (error) {
        this.logger.warn(
          `Could not re-parse base CV ${resume.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const profile = await this.prisma.careerProfile.findUnique({
      where: { userId },
    });
    const profileHint = profile
      ? [
          profile.currentRole,
          profile.currentCompany,
          profile.city,
          profile.country,
          profile.phone,
          profile.linkedinUrl,
          profile.githubUrl,
          profile.portfolioUrl,
          profile.summary,
        ]
          .filter(Boolean)
          .join('\n')
      : null;

    const enhanced = await this.parser.enhanceResumeContent({
      context,
      current: currentParsed,
      profileHint,
    });

    if (profile) {
      enhanced.headline =
        enhanced.headline ||
        [profile.currentRole, profile.currentCompany]
          .filter(Boolean)
          .join(' @ ') ||
        enhanced.headline;
      enhanced.phone = enhanced.phone || profile.phone || null;
      enhanced.location =
        enhanced.location ||
        [profile.city, profile.country].filter(Boolean).join(', ') ||
        null;
      enhanced.links = [
        ...(enhanced.links || []),
        profile.linkedinUrl,
        profile.githubUrl,
        profile.portfolioUrl,
      ].filter((item): item is string => Boolean(item));
    }

    return enhanced;
  }

  private async persistEnhancedPdf(
    userId: string,
    baseTitle: string,
    enhanced: EnhancedResumePayload,
    title: string | undefined,
    ats: ReturnType<typeof validateAtsResume>,
  ) {
    const pdfBuffer = await generateResumePdf(enhanced);
    const safeTitle = (
      title?.trim() || `${baseTitle || 'CV'} (ATS updated)`
    ).slice(0, 180);
    const fileKey = `uploads/${userId}/resumes/${randomUUID()}-enhanced.pdf`;
    const uploaded = await this.r2.putObject(
      fileKey,
      pdfBuffer,
      'application/pdf',
    );

    const maxVersion = await this.prisma.resume.aggregate({
      where: { userId },
      _max: { version: true },
    });
    const nextVersion = (maxVersion._max.version ?? 0) + 1;

    const existingResumes = await this.prisma.resume.findMany({
      where: { userId },
      select: { id: true, fileKey: true },
    });

    const created = await this.prisma.resume.create({
      data: {
        userId,
        title: safeTitle,
        fileUrl: uploaded.url,
        fileKey: uploaded.key,
        version: nextVersion,
        isDefault: true,
        parsedSkills: enhanced.skills as unknown as Prisma.InputJsonValue,
        parsedExperience:
          enhanced.experience as unknown as Prisma.InputJsonValue,
        parsedEducation:
          enhanced.education as unknown as Prisma.InputJsonValue,
      },
    });

    const resumePrefix = `uploads/${userId}/resumes/`;
    if (existingResumes.length > 0) {
      await this.prisma.resume.deleteMany({
        where: {
          userId,
          id: {
            in: existingResumes.map((entry) => entry.id),
          },
        },
      });
      await Promise.all(
        existingResumes.map(async (entry) => {
          if (!entry.fileKey?.startsWith(resumePrefix)) return;
          try {
            await this.r2.deleteObject(entry.fileKey);
          } catch (error) {
            this.logger.warn(
              `Best-effort R2 delete failed for enhanced CV replace ${entry.fileKey}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }),
      );
    }

    return {
      resumeId: created.id,
      title: created.title,
      version: created.version,
      isDefault: created.isDefault,
      fileUrl: created.fileUrl,
      replaced: existingResumes.length > 0,
      parsed: {
        skills: created.parsedSkills,
        experience: created.parsedExperience,
        education: created.parsedEducation,
      },
      draft: enhanced,
      ats,
    };
  }
}
