import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetBucketCorsCommand,
  GetObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  Injectable,
  Logger,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';

/** Prefer multipart for anything at/above S3's minimum part size. */
export const R2_MULTIPART_PART_SIZE = 5 * 1024 * 1024;
export const R2_SERVER_CHUNK_THRESHOLD = 5 * 1024 * 1024;

/** Default browser origins for direct R2 PUT (presigned) uploads. */
export const R2_DEFAULT_CORS_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

@Injectable()
export class R2StorageService implements OnModuleInit {
  private readonly logger = new Logger(R2StorageService.name);
  private client: S3Client | null = null;
  private bucket = '';
  private publicUrl = '';
  private corsOrigins: string[] = [...R2_DEFAULT_CORS_ORIGINS];

  constructor(private readonly configService: ConfigService) {
    const accountId = this.configService.get<string>('r2.accountId');
    const accessKeyId = this.configService.get<string>('r2.accessKeyId');
    const secretAccessKey = this.configService.get<string>('r2.secretAccessKey');
    this.bucket = this.configService.get<string>('r2.bucket') ?? '';
    this.publicUrl = (
      this.configService.get<string>('r2.publicUrl') ?? ''
    ).replace(/\/$/, '');
    this.corsOrigins = this.parseCorsOrigins(
      this.configService.get<string>('r2.corsOrigins'),
    );

    if (accountId && accessKeyId && secretAccessKey && this.bucket) {
      this.client = new S3Client({
        region: 'auto',
        endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId, secretAccessKey },
      });
    }
  }

  async onModuleInit() {
    if (!this.client) return;
    try {
      await this.ensureBucketCors();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Could not apply R2 bucket CORS (browser uploads may fail): ${message}`,
      );
    }
  }

  isConfigured(): boolean {
    return this.client !== null;
  }

  /**
   * Browser → R2 presigned PUT requires bucket CORS with exact origins.
   * R2 does not reliably accept AllowedOrigins: ["*"] with Content-Type.
   */
  async ensureBucketCors(origins = this.corsOrigins) {
    this.ensureConfigured();
    const allowedOrigins =
      origins.length > 0 ? origins : [...R2_DEFAULT_CORS_ORIGINS];

    await this.client!.send(
      new PutBucketCorsCommand({
        Bucket: this.bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: allowedOrigins,
              AllowedMethods: ['GET', 'PUT', 'HEAD', 'POST', 'DELETE'],
              AllowedHeaders: [
                'Content-Type',
                'Content-Length',
                'x-amz-content-sha256',
                'x-amz-checksum-crc32',
                'x-amz-sdk-checksum-algorithm',
                'x-amz-date',
                'Authorization',
              ],
              ExposeHeaders: ['ETag', 'Content-Length', 'x-amz-request-id'],
              MaxAgeSeconds: 3600,
            },
          ],
        },
      }),
    );

    this.logger.log(
      `R2 CORS applied for bucket "${this.bucket}" origins=[${allowedOrigins.join(', ')}]`,
    );
    return { bucket: this.bucket, origins: allowedOrigins };
  }

  async getBucketCors() {
    this.ensureConfigured();
    const result = await this.client!.send(
      new GetBucketCorsCommand({ Bucket: this.bucket }),
    );
    return result.CORSRules ?? [];
  }

  private parseCorsOrigins(raw?: string | null): string[] {
    const fromEnv = (raw ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    if (fromEnv.length === 0) {
      return [...R2_DEFAULT_CORS_ORIGINS];
    }
    // Always keep local dev origins so localhost uploads keep working.
    return Array.from(new Set([...R2_DEFAULT_CORS_ORIGINS, ...fromEnv]));
  }

  getPublicUrl(): string {
    return this.publicUrl;
  }

  /** Legacy single-file key for progress photo / general uploads. */
  buildObjectKey(userId: string, fileName: string) {
    const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    return `uploads/${userId}/${randomUUID()}-${safeName}`;
  }

  /** Staging key for chunked uploads pending product ingest (images/resumes). */
  buildStagingKey(userId: string, fileName: string) {
    const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    return `uploads/${userId}/staging/${randomUUID()}-${safeName}`;
  }

  buildResumeKey(userId: string, fileName: string) {
    const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    return `uploads/${userId}/resumes/${randomUUID()}-${safeName}`;
  }

  /**
   * User-scoped folder for optimized assets.
   * uploads/{userId}/{type}/{imageId}
   */
  buildUserImageFolder(userId: string, type: string, imageId: string) {
    const safeType = type.replace(/[^a-zA-Z0-9._-]/g, '_').toLowerCase();
    return `uploads/${userId}/${safeType}/${imageId}`;
  }

  publicUrlForKey(key: string) {
    return this.publicUrl ? `${this.publicUrl}/${key}` : key;
  }

  async createPresignedUpload(key: string, contentType: string, expiresIn = 900) {
    this.ensureConfigured();
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });
    const uploadUrl = await getSignedUrl(this.client!, command, { expiresIn });
    const fileUrl = this.publicUrlForKey(key);
    return { uploadUrl, fileUrl, expiresIn };
  }

  async createMultipartUpload(key: string, contentType: string) {
    this.ensureConfigured();
    const result = await this.client!.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
    if (!result.UploadId) {
      throw new ServiceUnavailableException('Failed to start multipart upload');
    }
    return {
      key,
      uploadId: result.UploadId,
      fileUrl: this.publicUrlForKey(key),
    };
  }

  async createPresignedUploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    expiresIn = 900,
  ) {
    this.ensureConfigured();
    const command = new UploadPartCommand({
      Bucket: this.bucket,
      Key: key,
      UploadId: uploadId,
      PartNumber: partNumber,
    });
    const uploadUrl = await getSignedUrl(this.client!, command, { expiresIn });
    return { uploadUrl, partNumber, expiresIn };
  }

  /** Server-side multipart part upload (used by same-origin proxy; no browser CORS). */
  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: Buffer,
  ) {
    this.ensureConfigured();
    const result = await this.client!.send(
      new UploadPartCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
        Body: body,
      }),
    );
    const etag = result.ETag;
    if (!etag) {
      throw new ServiceUnavailableException('R2 part upload missing ETag');
    }
    return { etag, partNumber };
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: Array<{ partNumber: number; etag: string }>,
  ) {
    this.ensureConfigured();
    const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    await this.client!.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: sorted.map((part) => ({
            ETag: part.etag,
            PartNumber: part.partNumber,
          })),
        },
      }),
    );
    return {
      key,
      url: this.publicUrlForKey(key),
    };
  }

  async abortMultipartUpload(key: string, uploadId: string) {
    this.ensureConfigured();
    await this.client!.send(
      new AbortMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
      }),
    );
  }

  /**
   * Server-side put. Large buffers use multipart (`@aws-sdk/lib-storage`)
   * so Nest→R2 stays reliable on slower links too.
   */
  async putObject(key: string, body: Buffer, contentType: string) {
    this.ensureConfigured();

    if (body.length >= R2_SERVER_CHUNK_THRESHOLD) {
      const upload = new Upload({
        client: this.client!,
        params: {
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: 'public, max-age=31536000, immutable',
        },
        partSize: R2_MULTIPART_PART_SIZE,
        queueSize: 4,
        leavePartsOnError: false,
      });
      await upload.done();
    } else {
      await this.client!.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: 'public, max-age=31536000, immutable',
        }),
      );
    }

    return {
      key,
      url: this.publicUrlForKey(key),
      bytes: body.length,
    };
  }

  async getObjectBuffer(key: string): Promise<Buffer> {
    this.ensureConfigured();
    const result = await this.client!.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
    const body = result.Body;
    if (!body) {
      throw new ServiceUnavailableException(`Empty object for key ${key}`);
    }
    if (Buffer.isBuffer(body)) {
      return body;
    }
    if (body instanceof Uint8Array) {
      return Buffer.from(body);
    }
    return this.streamToBuffer(body as Readable);
  }

  async deleteObject(key: string) {
    this.ensureConfigured();
    await this.client!.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }

  async deleteObjects(keys: string[]) {
    if (keys.length === 0) {
      return;
    }
    this.ensureConfigured();
    // R2/S3 DeleteObjects caps at 1000 keys per request
    for (let i = 0; i < keys.length; i += 1000) {
      const chunk = keys.slice(i, i + 1000);
      await this.client!.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: {
            Objects: chunk.map((Key) => ({ Key })),
            Quiet: true,
          },
        }),
      );
    }
  }

  private async streamToBuffer(stream: Readable): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  private ensureConfigured() {
    if (!this.client) {
      throw new ServiceUnavailableException('Cloudflare R2 is not configured');
    }
  }
}
