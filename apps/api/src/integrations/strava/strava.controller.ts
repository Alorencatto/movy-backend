import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { type AuthUser, CurrentUser } from '../../common/auth/decorators';
import {
  ConnectStravaDto,
  DisconnectStravaDto,
  ExternalActivitiesListResponseDto,
  ExternalActivityResponseDto,
  ListExternalActivitiesQueryDto,
  MatchExternalActivityDto,
  StravaConnectResponseDto,
  StravaDisconnectResponseDto,
  StravaStatusResponseDto,
  StravaSyncRateLimitResponseDto,
  StravaSyncResponseDto,
} from './dto/strava.dto';
import { StravaActivitiesService } from './strava-activities.service';
import { StravaOauthService } from './strava-oauth.service';
import { StravaSyncService } from './strava-sync.service';

@ApiTags('Strava')
@ApiBearerAuth()
@Controller()
export class StravaController {
  constructor(
    private readonly oauth: StravaOauthService,
    private readonly sync: StravaSyncService,
    private readonly activities: StravaActivitiesService,
  ) {}

  @Get('me/integrations/strava')
  @ApiOperation({ summary: 'Strava connection status' })
  @ApiResponse({ status: 200, type: StravaStatusResponseDto })
  getStatus(@CurrentUser() user: AuthUser) {
    return this.oauth.getStatus(user.id);
  }

  @Post('me/integrations/strava/connect')
  @ApiOperation({ summary: 'Start Strava OAuth; returns authorizationUrl' })
  @ApiBody({ type: ConnectStravaDto, required: false })
  @ApiResponse({ status: 201, type: StravaConnectResponseDto })
  connect(@CurrentUser() user: AuthUser, @Body() dto: ConnectStravaDto) {
    return this.oauth.createConnectUrl(user.id, dto?.returnTo ?? 'app');
  }

  @Delete('me/integrations/strava')
  @HttpCode(200)
  @ApiOperation({ summary: 'Disconnect Strava and purge imported data' })
  @ApiResponse({ status: 200, type: StravaDisconnectResponseDto })
  async disconnect(@CurrentUser() user: AuthUser, @Body() dto: DisconnectStravaDto) {
    void dto;
    await this.oauth.disconnect(user.id);
    return { disconnected: true };
  }

  @Post('me/integrations/strava/sync')
  @HttpCode(202)
  @ApiOperation({ summary: 'Enqueue manual re-sync (max 1/hour)' })
  @ApiResponse({ status: 202, type: StravaSyncResponseDto })
  @ApiResponse({ status: 429, type: StravaSyncRateLimitResponseDto })
  async syncNow(@CurrentUser() user: AuthUser) {
    this.oauth.assertConfigured();
    await this.sync.enqueueManualSync(user.id);
    return { enqueued: true };
  }

  @Get('me/external-activities')
  @ApiOperation({ summary: 'List imported external activities' })
  @ApiResponse({ status: 200, type: ExternalActivitiesListResponseDto })
  listActivities(
    @CurrentUser() user: AuthUser,
    @Query() query: ListExternalActivitiesQueryDto,
  ) {
    return this.activities.list(user.id, query);
  }

  @Get('me/external-activities/:id')
  @ApiOperation({ summary: 'Get a single imported external activity' })
  @ApiResponse({ status: 200, type: ExternalActivityResponseDto })
  getActivity(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.activities.getOne(user.id, id);
  }

  @Get('me/external-activities/:id/streams')
  @Header('Cache-Control', 'private, max-age=300')
  @ApiOperation({ summary: 'Proxy and downsample Strava activity streams (max 500 points)' })
  @ApiResponse({
    status: 200,
    description: 'Stream dictionary with up to 500 points per series. Missing series are omitted.',
    schema: {
      type: 'object',
      properties: Object.fromEntries(
        ['time', 'distance', 'heartrate', 'velocity_smooth', 'altitude', 'latlng'].map((key) => [
          key,
          {
            type: 'object',
            required: ['data'],
            properties: {
              data: {
                type: 'array',
                maxItems: 500,
                items: key === 'latlng'
                  ? { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' } }
                  : { type: 'number' },
              },
              original_size: { type: 'integer' },
              resolution: { type: 'string' },
              series_type: { type: 'string' },
            },
          },
        ]),
      ),
    },
  })
  getStreams(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    void res;
    return this.activities.getStreams(user.id, id);
  }

  @Post('me/external-activities/:id/match')
  @ApiOperation({ summary: 'Match an external activity to a running workout session' })
  @ApiResponse({ status: 201, type: ExternalActivityResponseDto })
  match(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: MatchExternalActivityDto,
  ) {
    return this.activities.matchToSession(user.id, id, dto.sessionId);
  }

  @Delete('me/external-activities/:id/match')
  @ApiOperation({ summary: 'Unmatch an external activity from its session' })
  @ApiResponse({ status: 200, type: ExternalActivityResponseDto })
  unmatch(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.activities.unmatch(user.id, id);
  }

  @Post('me/external-activities/:id/ignore')
  @ApiOperation({ summary: 'Ignore an external activity' })
  @ApiResponse({ status: 201, type: ExternalActivityResponseDto })
  ignore(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.activities.ignore(user.id, id);
  }

  @Post('me/external-activities/:id/register-free')
  @ApiOperation({ summary: 'Register an external activity as a free run session' })
  @ApiResponse({ status: 201, type: ExternalActivityResponseDto })
  registerFree(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.activities.registerAsFreeRun(user.id, id);
  }
}
