import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../../../../common/decorators/current-user.decorator';
import { successResponse } from '../../../../common/utils/api-response';
import {
  AbortChunkedUploadDto,
  ChunkedPartUrlDto,
  CompleteChunkedUploadDto,
  InitChunkedUploadDto,
} from '../dto/chunked-upload.dto';
import { ConfirmUploadDto } from '../dto/confirm-upload.dto';
import { ListUploadsQueryDto } from '../dto/list-uploads-query.dto';
import { PresignedUploadDto } from '../dto/presigned-upload.dto';
import { UploadsService } from '../services/uploads.service';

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
      'Start chunked R2 upload (single PUT under 5MB, multipart at/above 5MB)',
  })
  initChunked(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: InitChunkedUploadDto,
  ) {
    return this.uploadsService
      .initChunked(user.userId, dto)
      .then((data) => successResponse(data, 'Chunked upload initialized'));
  }

  @Post('chunked/part-url')
  @ApiOperation({ summary: 'Get a presigned URL for one multipart part' })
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
