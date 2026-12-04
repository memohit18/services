import {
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
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';
import { successResponse } from '../common/utils/api-response';
import { CompanyIntelService } from './company-intel.service';
import { ProviderUsageService } from './provider-usage.service';

@ApiTags('Company Intelligence')
@ApiBearerAuth()
@Controller('job-agent/companies')
export class CompanyIntelController {
  constructor(
    private readonly companyIntelService: CompanyIntelService,
    private readonly providerUsage: ProviderUsageService,
  ) {}

  @Get('provider-usage')
  @ApiOperation({ summary: 'Paid provider daily usage / remaining budget' })
  getProviderUsage() {
    return this.providerUsage
      .getUsage('apollo')
      .then((data) => successResponse(data));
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
