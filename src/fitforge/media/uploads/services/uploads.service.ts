import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { getPagination } from '../../../../common/dto/pagination-query.dto';
import { paginatedResponse } from '../../../../common/utils/api-response';
import {
  FitForgeCacheKeys,
  FitForgeCacheTTL,
  RedisService,
} from '../../../infrastructure/redis/redis.service';
import { PrismaService } from '../../../../prisma/prisma.service';
import { ConfirmUploadDto } from '../dto/confirm-upload.dto';
import {
  AbortChunkedUploadDto,
  ChunkedPartUrlDto,
  CompleteChunkedUploadDto,
  InitChunkedUploadDto,
  type ChunkedUploadPurpose,
} from '../dto/chunked-upload.dto';
import { ListUploadsQueryDto } from '../dto/list-uploads-query.dto';
import { PresignedUploadDto } from '../dto/presigned-upload.dto';
import {
  R2_MULTIPART_PART_SIZE,
  R2StorageService,
} from './r2-storage.service';

type PendingUpload = {
  userId: string;
  key: string;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  size: number;
  category: string;
  photoType?: string;
  purpose?: ChunkedUploadPurpose;
  mode?: 'single' | 'multipart';
  multipartUploadId?: string;
  partSize?: number;
  partCount?: number;
  completed?: boolean;
};

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

const ALLOWED_CONTENT_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/bmp',
  'image/tiff',
  'application/pdf',
]);

@Injectable()
export class UploadsService {
  constructor(
    private readonly r2: R2StorageService,
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
  ) {}

  async createPresignedUrl(userId: string, dto: PresignedUploadDto) {
    // Legacy single-PUT path — prefer /uploads/chunked for all new clients.
    const uploadId = randomUUID();
    const key = this.r2.buildObjectKey(userId, dto.fileName);
    const contentType = this.normalizeContentType(dto.contentType);
    const presigned = await this.r2.createPresignedUpload(key, contentType);

    const pending: PendingUpload = {
      userId,
      key,
      fileName: this.sanitizeFileName(dto.fileName),
      fileUrl: presigned.fileUrl,
      mimeType: contentType,
      size: dto.size ?? 0,
      category: dto.category,
      photoType: dto.photoType,
      purpose: 'progress',
      mode: 'single',
    };
    await this.redis.set(
      FitForgeCacheKeys.pendingUpload(uploadId),
      pending,
      FitForgeCacheTTL.PENDING_UPLOAD,
    );

    return { uploadId, ...presigned, key, mode: 'single' as const };
  }

  /**
   * Single entry-point for client uploads: small files → one proxied PUT,
   * larger files → R2 multipart with parallel proxied parts.
   * Bytes go browser → API → R2 (same-origin) so Cloudflare bucket CORS
   * is not required. Independent of image folder-path delete APIs.
   */
  async initChunked(userId: string, dto: InitChunkedUploadDto) {
    if (dto.size > MAX_UPLOAD_BYTES) {
      throw new BadRequestException('File must be 15MB or smaller');
    }

    const contentType = this.normalizeContentType(dto.contentType);
    this.assertContentTypeForPurpose(contentType, dto.purpose ?? 'general');

    const fileName = this.sanitizeFileName(dto.fileName);
    const purpose: ChunkedUploadPurpose = dto.purpose ?? 'general';
    const key = this.buildKeyForPurpose(userId, fileName, purpose);
    const uploadId = randomUUID();
    const fileUrl = this.r2.publicUrlForKey(key);

    if (dto.size < R2_MULTIPART_PART_SIZE) {
      const pending: PendingUpload = {
        userId,
        key,
        fileName,
        fileUrl,
        mimeType: contentType,
        size: dto.size,
        category: dto.category,
        photoType: dto.photoType,
        purpose,
        mode: 'single',
        partSize: dto.size,
        partCount: 1,
      };
      await this.redis.set(
        FitForgeCacheKeys.pendingUpload(uploadId),
        pending,
        FitForgeCacheTTL.PENDING_UPLOAD,
      );

      return {
        uploadId,
        key,
        fileUrl,
        mode: 'single' as const,
        transport: 'proxy' as const,
        partSize: dto.size,
        partCount: 1,
      };
    }

    const multipart = await this.r2.createMultipartUpload(key, contentType);
    const partCount = Math.ceil(dto.size / R2_MULTIPART_PART_SIZE);
    const pending: PendingUpload = {
      userId,
      key,
      fileName,
      fileUrl,
      mimeType: contentType,
      size: dto.size,
      category: dto.category,
      photoType: dto.photoType,
      purpose,
      mode: 'multipart',
      multipartUploadId: multipart.uploadId,
      partSize: R2_MULTIPART_PART_SIZE,
      partCount,
    };
    await this.redis.set(
      FitForgeCacheKeys.pendingUpload(uploadId),
      pending,
      FitForgeCacheTTL.PENDING_UPLOAD,
    );

    return {
      uploadId,
      key,
      fileUrl,
      mode: 'multipart' as const,
      transport: 'proxy' as const,
      multipartUploadId: multipart.uploadId,
      partSize: R2_MULTIPART_PART_SIZE,
      partCount,
    };
  }

  /**
   * Receive a file or multipart part from the browser and write it to R2
   * with server credentials (avoids cross-origin PUT to Cloudflare).
   */
  async proxyChunk(
    userId: string,
    uploadId: string,
    partNumber: number,
    file: { buffer: Buffer; size: number; mimetype?: string },
  ) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Empty upload chunk');
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new BadRequestException('File must be 15MB or smaller');
    }

    const pending = await this.requirePending(userId, uploadId);
    if (
      pending.partCount &&
      (partNumber < 1 || partNumber > pending.partCount)
    ) {
      throw new BadRequestException('Invalid part number');
    }

    if (pending.mode === 'single') {
      if (partNumber !== 1) {
        throw new BadRequestException('Single uploads only accept part 1');
      }
      if (file.size !== pending.size) {
        throw new BadRequestException('Uploaded size does not match init');
      }
      await this.r2.putObject(pending.key, file.buffer, pending.mimeType);
      return { partNumber: 1, etag: '"single"', bytes: file.size };
    }

    if (!pending.multipartUploadId) {
      throw new BadRequestException('Multipart session is missing');
    }

    const uploaded = await this.r2.uploadPart(
      pending.key,
      pending.multipartUploadId,
      partNumber,
      file.buffer,
    );
    return {
      partNumber: uploaded.partNumber,
      etag: uploaded.etag,
      bytes: file.size,
    };
  }

  async getChunkedPartUrl(userId: string, dto: ChunkedPartUrlDto) {
    const pending = await this.requirePending(userId, dto.uploadId);
    if (pending.mode === 'single') {
      throw new BadRequestException(
        'This upload uses the proxy endpoint, not part URLs',
      );
    }
    if (!pending.multipartUploadId) {
      throw new BadRequestException('Multipart session is missing');
    }
    if (
      pending.partCount &&
      (dto.partNumber < 1 || dto.partNumber > pending.partCount)
    ) {
      throw new BadRequestException('Invalid part number');
    }

    return this.r2.createPresignedUploadPart(
      pending.key,
      pending.multipartUploadId,
      dto.partNumber,
    );
  }

  async completeChunked(userId: string, dto: CompleteChunkedUploadDto) {
    const pending = await this.requirePending(userId, dto.uploadId);

    if (pending.mode === 'single') {
      // Client already PUT the object; mark complete for product ingest.
      pending.completed = true;
      await this.redis.set(
        FitForgeCacheKeys.pendingUpload(dto.uploadId),
        pending,
        FitForgeCacheTTL.PENDING_UPLOAD,
      );
      return {
        uploadId: dto.uploadId,
        key: pending.key,
        fileUrl: pending.fileUrl,
        size: pending.size,
        mimeType: pending.mimeType,
        purpose: pending.purpose ?? 'general',
        category: pending.category,
        photoType: pending.photoType ?? null,
        fileName: pending.fileName,
      };
    }

    if (!pending.multipartUploadId) {
      throw new BadRequestException('Multipart session is missing');
    }

    const parts = dto.parts.map((part) => ({
      partNumber: part.partNumber,
      etag: this.normalizeEtag(part.etag),
    }));

    await this.r2.completeMultipartUpload(
      pending.key,
      pending.multipartUploadId,
      parts,
    );

    pending.completed = true;
    await this.redis.set(
      FitForgeCacheKeys.pendingUpload(dto.uploadId),
      pending,
      FitForgeCacheTTL.PENDING_UPLOAD,
    );

    return {
      uploadId: dto.uploadId,
      key: pending.key,
      fileUrl: pending.fileUrl,
      size: pending.size,
      mimeType: pending.mimeType,
      purpose: pending.purpose ?? 'general',
      category: pending.category,
      photoType: pending.photoType ?? null,
      fileName: pending.fileName,
    };
  }

  async abortChunked(userId: string, dto: AbortChunkedUploadDto) {
    const pending = await this.requirePending(userId, dto.uploadId);
    if (pending.mode === 'multipart' && pending.multipartUploadId) {
      try {
        await this.r2.abortMultipartUpload(
          pending.key,
          pending.multipartUploadId,
        );
      } catch {
        // Best-effort abort
      }
    }
    await this.redis.del(FitForgeCacheKeys.pendingUpload(dto.uploadId));
    return { uploadId: dto.uploadId, aborted: true };
  }

  /** Used by image/resume ingest — completed chunked session only. */
  async consumeCompletedUpload(userId: string, uploadId: string) {
    const pending = await this.requirePending(userId, uploadId);
    if (!pending.completed) {
      throw new BadRequestException(
        'Upload is not completed yet. Finish chunked upload first.',
      );
    }
    await this.redis.del(FitForgeCacheKeys.pendingUpload(uploadId));
    return pending;
  }

  async peekCompletedUpload(userId: string, uploadId: string) {
    const pending = await this.requirePending(userId, uploadId);
    if (!pending.completed) {
      throw new BadRequestException(
        'Upload is not completed yet. Finish chunked upload first.',
      );
    }
    return pending;
  }

  async confirm(userId: string, dto: ConfirmUploadDto) {
    const pending = await this.redis.get<PendingUpload>(
      FitForgeCacheKeys.pendingUpload(dto.uploadId),
    );
    if (!pending || pending.userId !== userId) {
      throw new NotFoundException('Pending upload not found or expired');
    }

    const upload = await this.prisma.upload.create({
      data: {
        userId,
        fileName: pending.fileName,
        fileKey: pending.key,
        fileUrl: dto.fileUrl,
        mimeType: pending.mimeType,
        size: dto.size,
        category: pending.category,
      },
    });

    const photoType = dto.photoType ?? pending.photoType;
    if (
      pending.category === 'progress' &&
      photoType &&
      ['front', 'side', 'back'].includes(photoType)
    ) {
      const data =
        photoType === 'front'
          ? { frontImageUrl: dto.fileUrl }
          : photoType === 'side'
            ? { sideImageUrl: dto.fileUrl }
            : { backImageUrl: dto.fileUrl };

      const photo = await this.prisma.progressPhoto.create({
        data: { userId, ...data },
      });
      await this.redis.del(FitForgeCacheKeys.pendingUpload(dto.uploadId));
      return { upload, progressPhoto: photo };
    }

    await this.redis.del(FitForgeCacheKeys.pendingUpload(dto.uploadId));
    return { upload };
  }

  async list(userId: string, query: ListUploadsQueryDto) {
    const { page, limit, skip } = getPagination(query);
    const where = {
      userId,
      ...(query.category ? { category: query.category } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.upload.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.upload.count({ where }),
    ]);
    return paginatedResponse(items, total, page, limit);
  }

  async remove(userId: string, id: string) {
    const upload = await this.prisma.upload.findFirst({
      where: { id, userId },
    });
    if (!upload) {
      throw new NotFoundException('Upload not found');
    }

    await this.r2.deleteObject(upload.fileKey);
    await this.prisma.upload.delete({ where: { id } });
    return { id };
  }

  private async requirePending(userId: string, uploadId: string) {
    const pending = await this.redis.get<PendingUpload>(
      FitForgeCacheKeys.pendingUpload(uploadId),
    );
    if (!pending || pending.userId !== userId) {
      throw new NotFoundException('Pending upload not found or expired');
    }
    return pending;
  }

  private buildKeyForPurpose(
    userId: string,
    fileName: string,
    purpose: ChunkedUploadPurpose,
  ) {
    if (purpose === 'resume') {
      return this.r2.buildResumeKey(userId, fileName);
    }
    if (purpose === 'image') {
      return this.r2.buildStagingKey(userId, fileName);
    }
    return this.r2.buildObjectKey(userId, fileName);
  }

  private normalizeContentType(value: string) {
    const mime = value.trim().toLowerCase();
    if (!ALLOWED_CONTENT_TYPES.has(mime) && !mime.startsWith('image/')) {
      throw new BadRequestException(`Unsupported content type: ${value}`);
    }
    if (mime.includes('svg') || mime === 'text/html') {
      throw new BadRequestException('Unsupported content type');
    }
    return mime;
  }

  private assertContentTypeForPurpose(
    contentType: string,
    purpose: ChunkedUploadPurpose,
  ) {
    if (purpose === 'resume' && contentType !== 'application/pdf') {
      throw new BadRequestException('Resume uploads must be application/pdf');
    }
    if (
      (purpose === 'image' || purpose === 'progress') &&
      !contentType.startsWith('image/')
    ) {
      throw new BadRequestException('Expected an image content type');
    }
  }

  private sanitizeFileName(name: string) {
    const base = name.split(/[/\\]/).pop() || 'file';
    return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 160) || 'file';
  }

  private normalizeEtag(etag: string) {
    const trimmed = etag.trim();
    if (!trimmed) {
      throw new BadRequestException('Missing part ETag');
    }
    return trimmed.startsWith('"') ? trimmed : `"${trimmed}"`;
  }
}
