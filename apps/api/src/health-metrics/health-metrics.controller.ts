import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@open-gym/domain';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import { BatchHealthMetricsDto } from './dto/health-metrics.dto';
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

  @Get('me/workout-sessions/:id/health-metrics')
  @ApiOperation({ summary: 'List health metrics linked to own workout session' })
  @ApiResponse({ status: 200, description: 'Health metrics for session' })
  listOwn(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) sessionId: string,
  ) {
    return this.healthMetricsService.listOwnSessionMetrics(user.id, sessionId);
  }

  @Get('students/:id/workout-sessions/:sessionId/health-metrics')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'List health metrics for a linked student session' })
  @ApiResponse({ status: 200, description: 'Health metrics for session' })
  listStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
  ) {
    return this.healthMetricsService.listStudentSessionMetrics(user.id, studentId, sessionId);
  }
}
