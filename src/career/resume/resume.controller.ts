import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { successResponse } from '../../common/utils/api-response';
import { EnhanceResumeDto } from './dto/enhance-resume.dto';
import { ExportEnhancedResumeDto } from './dto/export-enhanced-resume.dto';
import { IngestResumeFromUploadDto } from './dto/ingest-resume.dto';
import { UploadResumeDto } from './dto/upload-resume.dto';
import { ResumeService } from './resume.service';

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

function isPdfFile(file: { mimetype?: string; originalname?: string }) {
  const mime = (file.mimetype || '').toLowerCase();
  const name = (file.originalname || '').toLowerCase();
  return mime === 'application/pdf' || name.endsWith('.pdf');
}

@ApiTags('Career Resumes')
@ApiBearerAuth()
@Controller('career/resumes')
export class ResumeController {
  constructor(private readonly resumeService: ResumeService) {}

  @Post('upload')
  @ApiOperation({
    summary:
      'Upload a CV PDF to object storage (replaces any existing CV for the user), persist metadata, and AI-parse skills/experience/education',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        title: {
          type: 'string',
          example: 'Software Engineer CV',
        },
        file: {
          type: 'string',
          format: 'binary',
          description: 'PDF only',
        },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_UPLOAD_BYTES },
      fileFilter: (_req, file, callback) => {
        if (!isPdfFile(file)) {
          callback(
            new BadRequestException('Only PDF CV uploads are accepted'),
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
    @Body() dto: UploadResumeDto,
  ) {
    return this.resumeService
      .upload(user.userId, file, dto)
      .then((data) => successResponse(data, 'CV uploaded'));
  }

  @Post('ingest')
  @ApiOperation({
    summary:
      'Ingest a completed chunked R2 PDF upload (purpose=resume) and parse it',
  })
  ingest(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: IngestResumeFromUploadDto,
  ) {
    return this.resumeService
      .ingestFromChunkedUpload(user.userId, {
        uploadId: dto.uploadId,
        title: dto.title,
      })
      .then((data) => successResponse(data, 'CV uploaded'));
  }

  @Get()
  @ApiOperation({ summary: 'List CV/resume PDFs for current user' })
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.resumeService
      .list(user.userId)
      .then((data) => successResponse(data));
  }

  @Post(':id/enhance/preview')
  @ApiOperation({
    summary:
      'Preview ATS-structured CV draft from context (no PDF generated yet)',
  })
  previewEnhance(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EnhanceResumeDto,
  ) {
    return this.resumeService
      .previewEnhance(user.userId, id, dto)
      .then((data) => successResponse(data, 'CV draft ready for preview'));
  }

  @Post(':id/enhance/export')
  @ApiOperation({
    summary:
      'Export an approved ATS draft as PDF, store it, and return the download URL',
  })
  exportEnhance(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ExportEnhancedResumeDto,
  ) {
    return this.resumeService
      .exportEnhancedDraft(user.userId, id, dto)
      .then((data) => successResponse(data, 'CV updated and exported'));
  }

  @Post(':id/enhance')
  @ApiOperation({
    summary:
      'One-shot enhance + export (prefer /enhance/preview then /enhance/export)',
  })
  enhance(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EnhanceResumeDto,
  ) {
    return this.resumeService
      .enhanceAndExport(user.userId, id, dto)
      .then((data) => successResponse(data, 'CV updated and exported'));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a CV (storage object + DB row)' })
  remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.resumeService
      .remove(user.userId, id)
      .then((data) => successResponse(data, 'CV deleted'));
  }

  @Patch(':id/default')
  @ApiOperation({ summary: 'Mark a CV as the default' })
  setDefault(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.resumeService
      .setDefault(user.userId, id)
      .then((data) => successResponse(data, 'Default CV updated'));
  }
}
