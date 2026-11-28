import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../../../../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../../../../common/decorators/current-user.decorator';
import { successResponse } from '../../../../common/utils/api-response';
import {
  DeleteImageByPathDto,
  IngestImageFromUploadDto,
  ListImagesQueryDto,
  UploadImageDto,
} from '../dto/upload-image.dto';
import { ImagesService } from '../services/images.service';
import { isAllowedImageMime } from '../utils/assert-safe-image';

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

@ApiTags('Images (R2 + Mongo)')
@ApiBearerAuth()
@Controller('images')
export class ImagesController {
  constructor(private readonly imagesService: ImagesService) {}

  @Post()
  @ApiOperation({
    summary:
      'Upload image → optimize → multi-size WebP/JPEG/AVIF → Cloudflare R2 → MongoDB',
    description:
      'Idempotency-Key is optional. Without it, server still dedupes by file SHA-256 + type for ~10 minutes.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Optional. If omitted, content-hash dedupe still applies.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'type'],
      properties: {
        type: {
          type: 'string',
          example: 'profile',
          description: 'Free-form: food | profile | progress | …',
        },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: {
        fileSize: MAX_UPLOAD_BYTES,
        files: 1,
        fields: 8,
        fieldNameSize: 64,
        fieldSize: 1024,
      },
      fileFilter: (_req, file, callback) => {
        if (!isAllowedImageMime(file.mimetype)) {
          callback(
            new BadRequestException(
              'Only image uploads are accepted (no SVG/HTML).',
            ),
            false,
          );
          return;
        }
        const name = (file.originalname || '').toLowerCase();
        if (name.endsWith('.svg') || name.endsWith('.html') || name.endsWith('.htm')) {
          callback(
            new BadRequestException('SVG/HTML uploads are not allowed'),
            false,
          );
          return;
        }
        callback(null, true);
      },
    }),
  )
  upload(
    @CurrentUser() user: CurrentUserPayload,
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: UploadImageDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.imagesService
      .upload(user.userId, dto.type, file, idempotencyKey)
      .then((data) =>
        successResponse(
          data,
          data.deduped ? 'Image already uploaded' : 'Image uploaded',
        ),
      );
  }

  @Post('ingest')
  @ApiOperation({
    summary:
      'Ingest a completed chunked R2 upload (purpose=image) into optimized variants',
    description:
      'Use after POST /uploads/chunked/complete. Independent of DELETE /images/by-path.',
  })
  ingest(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: IngestImageFromUploadDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.imagesService
      .ingestFromChunkedUpload(user.userId, {
        uploadId: dto.uploadId,
        type: dto.type,
        idempotencyKey,
      })
      .then((data) =>
        successResponse(
          data,
          data.deduped ? 'Image already uploaded' : 'Image ingested',
        ),
      );
  }

  @Get()
  @ApiOperation({
    summary: 'List all images for the authenticated user (optional ?type=)',
  })
  list(
    @CurrentUser() user: CurrentUserPayload,
    @Query() query: ListImagesQueryDto,
  ) {
    return this.imagesService.list(user.userId, query);
  }

  @Delete('by-path')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Delete image by folder path / key / public URL (R2 objects + MongoDB)',
  })
  @ApiBody({ type: DeleteImageByPathDto })
  removeByPath(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: DeleteImageByPathDto,
  ) {
    return this.imagesService
      .removeByPath(user.userId, dto)
      .then((data) => successResponse(data, 'Image deleted'));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one image by id' })
  getOne(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    return this.imagesService
      .getOne(user.userId, id)
      .then((data) => successResponse(data));
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Delete image by MongoDB id (all R2 variants + MongoDB entry)',
  })
  remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    return this.imagesService
      .remove(user.userId, id)
      .then((data) => successResponse(data, 'Image deleted'));
  }
}
