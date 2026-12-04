import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';
import { successResponse } from '../common/utils/api-response';
import { SourcesService } from '../job-agent/sources/sources.service';
import { ApolloClient } from './apollo.client';
import { CompanyIntelService } from './company-intel.service';
import { ProviderUsageService } from './provider-usage.service';

class ConfigureApolloDto {
  @ApiProperty({ description: 'Apollo API key (sent as x-api-key header)' })
  @IsString()
  @MinLength(8)
  apiKey!: string;

  /** Apollo rejects query api_key; header is the only supported mode. */
  @ApiProperty({
    required: false,
    enum: ['header'],
    default: 'header',
    description: 'Auth placement — Apollo only supports header (x-api-key)',
  })
  @IsOptional()
  @IsIn(['header'])
  keyPlacement?: 'header';
}

@ApiTags('Company Intelligence')
@ApiBearerAuth()
@Controller('job-agent/companies')
export class CompanyIntelController {
  constructor(
    private readonly companyIntelService: CompanyIntelService,
    private readonly providerUsage: ProviderUsageService,
    private readonly apollo: ApolloClient,
    private readonly sources: SourcesService,
  ) {}

  @Get('provider-usage')
  @ApiOperation({ summary: 'Paid provider daily usage / remaining budget' })
  getProviderUsage() {
    return this.providerUsage
      .getUsage('apollo')
      .then((data) => successResponse(data));
  }

  @Post('apollo-config')
  @ApiOperation({
    summary:
      'Set Apollo API key for this process (x-api-key header), upsert Discovery connection. Prefer APOLLO_API_KEY in env for persistence.',
  })
  async configureApollo(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: ConfigureApolloDto,
  ) {
    const apiKey = dto.apiKey?.trim();
    if (!apiKey) {
      throw new BadRequestException('apiKey is required');
    }
    this.apollo.setRuntimeApiKey(apiKey);
    const health = await this.apollo.healthCheck();
    const connection = await this.sources.upsertApolloPeopleConnection(
      user.userId,
      health,
    );
    return successResponse(
      {
        configured: true,
        healthy: health.healthy,
        isLoggedIn: health.isLoggedIn,
        authHeader: 'x-api-key',
        connectionId: connection.id,
        healthStatus: connection.healthStatus,
      },
      health.isLoggedIn
        ? 'Apollo key accepted'
        : 'Apollo key set but auth/health did not confirm login',
    );
  }

  @Get('by-job/:jobPostingId')
  @ApiOperation({ summary: 'Resolve company intel for a matched job' })
  byJob(
    @CurrentUser() user: CurrentUserPayload,
    @Param('jobPostingId', ParseUUIDPipe) jobPostingId: string,
  ) {
    return this.companyIntelService
      .getCompanyForJob(user.userId, jobPostingId)
      .then((data) => successResponse(data));
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Company intel with potential employees and verified referrals separated',
  })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.companyIntelService
      .getCompany(id)
      .then((data) => successResponse(data));
  }

  @Post(':id/refresh-intel')
  @ApiOperation({ summary: 'Enqueue company intel refresh' })
  refresh(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('jobPostingId') jobPostingId?: string,
  ) {
    return this.companyIntelService
      .enqueueRefresh(user.userId, id, jobPostingId)
      .then((data) => successResponse(data, 'Intel refresh enqueued'));
  }
}
