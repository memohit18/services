import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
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
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../../../../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../../../../common/decorators/current-user.decorator';
import { successResponse } from '../../../../common/utils/api-response';
import {
  AbortChunkedUploadDto,
  ChunkedPartUrlDto,
  CompleteChunkedUploadDto,
  InitChunkedUploadDto,
  ProxyChunkedUploadDto,
} from '../dto/chunked-upload.dto';
import { ConfirmUploadDto } from '../dto/confirm-upload.dto';
import { ListUploadsQueryDto } from '../dto/list-uploads-query.dto';
import { PresignedUploadDto } from '../dto/presigned-upload.dto';
import { UploadsService } from '../services/uploads.service';

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

@ApiTags('Uploads')
@ApiBearerAuth()
@Controller('uploads')
export class UploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @Post('presigned-url')
  @ApiOperation({
    summary:
      'Legacy single-PUT presigned URL (prefer POST /uploads/chunked/init)',
  })
  presigned(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: PresignedUploadDto,
  ) {
    return this.uploadsService
      .createPresignedUrl(user.userId, dto)
      .then((data) => successResponse(data, 'Presigned URL generated'));
  }

  @Post('chunked/init')
  @ApiOperation({
    summary:
      'Start chunked R2 upload (single under 5MB, multipart at/above 5MB; bytes via /chunked/proxy)',
  })
  initChunked(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: InitChunkedUploadDto,
  ) {
    return this.uploadsService
      .initChunked(user.userId, dto)
      .then((data) => successResponse(data, 'Chunked upload initialized'));
  }

  @Post('chunked/proxy')
  @ApiOperation({
    summary:
      'Upload a file or multipart part to R2 via the API (same-origin; avoids R2 CORS)',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'uploadId', 'partNumber'],
      properties: {
        uploadId: { type: 'string', format: 'uuid' },
        partNumber: { type: 'integer', minimum: 1 },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_UPLOAD_BYTES },
    }),
  )
  proxyChunk(
    @CurrentUser() user: CurrentUserPayload,
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: ProxyChunkedUploadDto,
  ) {
    if (!file) {
      throw new BadRequestException('file is required');
    }
    return this.uploadsService
      .proxyChunk(user.userId, dto.uploadId, dto.partNumber, file)
      .then((data) => successResponse(data, 'Chunk uploaded'));
  }

  @Post('chunked/part-url')
  @ApiOperation({
    summary:
      'Optional: get a direct R2 presigned part URL (requires bucket CORS)',
  })
  partUrl(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: ChunkedPartUrlDto,
  ) {
    return this.uploadsService
      .getChunkedPartUrl(user.userId, dto)
      .then((data) => successResponse(data, 'Part URL generated'));
  }

  @Post('chunked/complete')
  @ApiOperation({
    summary: 'Complete chunked R2 upload (ready for product ingest)',
  })
  completeChunked(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CompleteChunkedUploadDto,
  ) {
    return this.uploadsService
      .completeChunked(user.userId, dto)
      .then((data) => successResponse(data, 'Chunked upload completed'));
  }

  @Post('chunked/abort')
  @ApiOperation({ summary: 'Abort an in-progress chunked R2 upload' })
  abortChunked(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: AbortChunkedUploadDto,
  ) {
    return this.uploadsService
      .abortChunked(user.userId, dto)
      .then((data) => successResponse(data, 'Chunked upload aborted'));
  }

  @Post('confirm')
  @ApiOperation({ summary: 'Confirm upload and persist Upload metadata' })
  confirm(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: ConfirmUploadDto,
  ) {
    return this.uploadsService
      .confirm(user.userId, dto)
      .then((data) => successResponse(data, 'Upload confirmed'));
  }

  @Get()
  @ApiOperation({ summary: 'List uploads for current user' })
  list(
    @CurrentUser() user: CurrentUserPayload,
    @Query() query: ListUploadsQueryDto,
  ) {
    return this.uploadsService.list(user.userId, query);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete uploaded file' })
  remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    return this.uploadsService
      .remove(user.userId, id)
      .then((data) => successResponse(data, 'Upload deleted'));
  }
}
