import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { successResponse } from '../../common/utils/api-response';
import { DiscoveryPulseService } from '../discovery/discovery-pulse.service';
import { CreateSourceConnectionDto } from './dto/create-source-connection.dto';
import { UpdateSourceConnectionDto } from './dto/update-source-connection.dto';
import { SourcesService } from './sources.service';

@ApiTags('Job Agent Sources')
@ApiBearerAuth()
@Controller('job-agent')
export class SourcesController {
  constructor(
    private readonly sourcesService: SourcesService,
    private readonly discoveryPulse: DiscoveryPulseService,
  ) {}

  @Get('discovery/pulse')
  @ApiOperation({
    summary:
      'Live Discovery pulse — active AI worker + last feed-validation gate',
  })
  getDiscoveryPulse() {
    return successResponse(this.discoveryPulse.getPulse());
  }

  @Get('source-definitions')
  @ApiOperation({ summary: 'List global job source definitions' })
  listDefinitions() {
    return this.sourcesService
      .listDefinitions()
      .then((data) => successResponse(data));
  }

  @Get('job-sources')
  @ApiOperation({
    summary: 'List user source connections with health + last sync',
  })
  listConnections(@CurrentUser() user: CurrentUserPayload) {
    return this.sourcesService
      .listConnections(user.userId)
      .then((data) => successResponse(data));
  }

  @Post('job-sources')
  @ApiOperation({ summary: 'Connect a source definition for the current user' })
  createConnection(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateSourceConnectionDto,
  ) {
    return this.sourcesService
      .createConnection(user.userId, dto)
      .then((data) => successResponse(data, 'Source connection created'));
  }

  @Patch('job-sources/:id')
  @ApiOperation({ summary: 'Update a user source connection' })
  updateConnection(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSourceConnectionDto,
  ) {
    return this.sourcesService
      .updateConnection(user.userId, id, dto)
      .then((data) => successResponse(data, 'Source connection updated'));
  }

  @Post('job-sources/:id/sync')
  @ApiOperation({
    summary:
      'Enqueue discovery sync (job boards) or Apollo health refresh (people intel)',
  })
  sync(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.sourcesService.enqueueSync(user.userId, id).then((data) => {
      const healthOnly =
        data &&
        typeof data === 'object' &&
        'healthOnly' in data &&
        Boolean((data as { healthOnly?: boolean }).healthOnly);
      return successResponse(
        data,
        healthOnly ? 'Apollo health refreshed' : 'Sync enqueued',
      );
    });
  }

  @Get('sync-runs')
  @ApiOperation({ summary: 'List recent sync runs for discovery dashboard' })
  listSyncRuns(
    @CurrentUser() user: CurrentUserPayload,
    @Query('connectionId') connectionId?: string,
  ) {
    return this.sourcesService
      .listSyncRuns(user.userId, connectionId)
      .then((data) => successResponse(data));
  }
}
