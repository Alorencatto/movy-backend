import { Controller, Get, HttpStatus, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ErrorCode, UserRole } from '@open-gym/domain';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import { AppException } from '../common/errors/app.exception';
import { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import { LoadEvolutionQueryDto } from './dto/load-evolution.dto';
import { ProgressSummaryQueryDto, progressSummarySchema } from './dto/progress-summary.dto';
import { StudentTimelineQueryDto } from './dto/student-timeline.dto';
import { HistoryService } from './history.service';
import { ProgressSummaryService } from './progress-summary.service';

const studentIdPipe = new ParseUUIDPipe({
  exceptionFactory: () =>
    new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student link not found.'),
});

@ApiTags('History')
@ApiBearerAuth()
@Controller()
export class HistoryController {
  constructor(
    private readonly historyService: HistoryService,
    private readonly progressSummaryService: ProgressSummaryService,
  ) {}

  @Get('me/exercises/:id/history')
  @ApiOperation({ summary: 'Get personal execution history and last load for an exercise' })
  @ApiResponse({ status: 200, description: 'Exercise history and last recorded load' })
  getExerciseHistory(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) exerciseId: string,
    @Query() query: CursorPaginationQueryDto,
  ) {
    return this.historyService.getOwnExerciseHistory(user.id, exerciseId, query);
  }

  @Get('me/exercises/:id/load-evolution')
  @ApiOperation({ summary: 'Get load evolution time series for an exercise' })
  @ApiResponse({ status: 200, description: 'Load evolution points' })
  getOwnLoadEvolution(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) exerciseId: string,
    @Query() query: LoadEvolutionQueryDto,
  ) {
    return this.historyService.getOwnLoadEvolution(user.id, exerciseId, query);
  }

  @Get('students/:studentId/exercises/:id/load-evolution')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Get load evolution for a linked student exercise' })
  @ApiResponse({ status: 200, description: 'Load evolution points' })
  @ApiResponse({ status: 404, description: 'Student link or exercise not found' })
  getStudentLoadEvolution(
    @CurrentUser() user: AuthUser,
    @Param('studentId', new ParseUUIDPipe()) studentId: string,
    @Param('id', new ParseUUIDPipe()) exerciseId: string,
    @Query() query: LoadEvolutionQueryDto,
  ) {
    return this.historyService.getStudentLoadEvolution(user.id, studentId, exerciseId, query);
  }

  @Get('students/:id/timeline')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({
    summary: 'Unified student timeline (sessions + plan activations)',
    description: 'Uses session finishedAt for ordering. periodDays: 30 | 90 | 180.',
  })
  @ApiResponse({ status: 200, description: 'Paginated timeline items' })
  @ApiResponse({ status: 404, description: 'Student link not found' })
  getStudentTimeline(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @Query() query: StudentTimelineQueryDto,
  ) {
    return this.historyService.getStudentTimeline(user.id, studentId, query);
  }

  @Get('students/:studentId/progress-summary')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({
    summary: 'Student progress summary for a personal with an active link',
    description:
      'Deterministic adherence, strength volume and running totals. Strava-sourced runs are excluded. Default window: last 28 civil days in the student timezone.',
  })
  @ApiResponse({ status: 200, description: 'Progress summary', schema: progressSummarySchema })
  @ApiResponse({ status: 400, description: 'Invalid window' })
  @ApiResponse({ status: 404, description: 'Student link not found' })
  getStudentProgressSummary(
    @CurrentUser() user: AuthUser,
    @Param('studentId', studentIdPipe) studentId: string,
    @Query() query: ProgressSummaryQueryDto,
  ) {
    return this.progressSummaryService.getStudentProgressSummary(user.id, studentId, query);
  }
}
