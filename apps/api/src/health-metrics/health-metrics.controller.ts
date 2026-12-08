import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@open-gym/domain';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import { BatchHealthMetricsDto, HealthMetricsQueryDto } from './dto/health-metrics.dto';
import { HealthMetricsService } from './health-metrics.service';

@ApiTags('Health Metrics')
@ApiBearerAuth()
@Controller()
export class HealthMetricsController {
  constructor(private readonly healthMetricsService: HealthMetricsService) {}

  @Post('me/health-metrics/batch')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Ingest health metric samples from the mobile app' })
  @ApiResponse({ status: 201, description: 'Batch accepted' })
  ingestBatch(@CurrentUser() user: AuthUser, @Body() dto: BatchHealthMetricsDto) {
    return this.healthMetricsService.ingestBatch(user.id, dto);
  }

  @Get('me/health-metrics')
  @ApiOperation({ summary: 'List own health metrics in a time window' })
  @ApiResponse({ status: 200, description: 'Health metrics for window' })
  listOwn(@CurrentUser() user: AuthUser, @Query() query: HealthMetricsQueryDto) {
    return this.healthMetricsService.listOwnMetrics(user.id, query);
  }

  @Get('students/:id/health-metrics')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'List health metrics for a linked student in a time window' })
  @ApiResponse({ status: 200, description: 'Student health metrics for window' })
  listStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @Query() query: HealthMetricsQueryDto,
  ) {
    return this.healthMetricsService.listStudentMetrics(user.id, studentId, query);
  }

  @Get('me/workout-sessions/:id/health-metrics')
  @ApiOperation({ summary: 'List health metrics linked to own workout session' })
  @ApiResponse({ status: 200, description: 'Health metrics for session' })
  listOwnSession(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) sessionId: string,
  ) {
    return this.healthMetricsService.listOwnSessionMetrics(user.id, sessionId);
  }

  @Get('me/workout-sessions/:id/health-metrics/summary')
  @ApiOperation({ summary: 'Summarize health metrics for own workout session' })
  @ApiResponse({ status: 200, description: 'Aggregated metrics for session' })
  summarizeOwnSession(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) sessionId: string,
  ) {
    return this.healthMetricsService.summarizeOwnSession(user.id, sessionId);
  }

  @Get('students/:id/workout-sessions/:sessionId/health-metrics')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'List health metrics for a linked student session' })
  @ApiResponse({ status: 200, description: 'Health metrics for session' })
  listStudentSession(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
  ) {
    return this.healthMetricsService.listStudentSessionMetrics(user.id, studentId, sessionId);
  }

  @Get('students/:id/workout-sessions/:sessionId/health-metrics/summary')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Summarize health metrics for a linked student session' })
  @ApiResponse({ status: 200, description: 'Aggregated metrics for session' })
  summarizeStudentSession(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
  ) {
    return this.healthMetricsService.summarizeStudentSession(user.id, studentId, sessionId);
  }
}
