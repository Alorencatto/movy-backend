import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@open-gym/domain';
import type { Response } from 'express';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import {
  paginatedSessionsWithEffortSchema,
  PatchWorkoutSessionDto,
  sessionWithEffortSchema,
  SubmitWorkoutSessionDto,
  workoutSessionsSummarySchema,
} from './dto/workout-sessions.dto';
import { WorkoutSessionsService } from './workout-sessions.service';

@ApiTags('Workout Sessions')
@ApiBearerAuth()
@Controller()
export class WorkoutSessionsController {
  constructor(private readonly workoutSessionsService: WorkoutSessionsService) {}

  @Get('me/workouts')
  @ApiOperation({ summary: 'List active workouts available for execution' })
  listAvailableWorkouts(@CurrentUser() user: AuthUser, @Query() query: CursorPaginationQueryDto) {
    return this.workoutSessionsService.listAvailableWorkouts(user.id, query);
  }

  @Get('me/workouts/:id/offline-package')
  @ApiOperation({ summary: 'Download workout plan, revision, and latest loads for offline execution' })
  getOfflinePackage(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) workoutId: string,
  ) {
    return this.workoutSessionsService.getOfflinePackage(user.id, workoutId);
  }

  @Post('me/workout-sessions')
  @ApiOperation({ summary: 'Submit a completed workout session idempotently' })
  @ApiResponse({ status: 201, description: 'Session recorded', schema: sessionWithEffortSchema })
  @ApiResponse({ status: 200, description: 'Idempotent replay returned existing session', schema: sessionWithEffortSchema })
  @ApiResponse({ status: 403, description: 'Trainer-student link revoked while offline' })
  @ApiResponse({ status: 404, description: 'Workout unavailable or not found' })
  @ApiResponse({ status: 409, description: 'Idempotency conflict (different payload for same ID)' })
  async submitSession(
    @CurrentUser() user: AuthUser,
    @Body() dto: SubmitWorkoutSessionDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.workoutSessionsService.submitWorkoutSession(user.id, dto);
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.body;
  }

  @Get('me/workout-sessions')
  @ApiOperation({ summary: 'List own recorded workout sessions' })
  @ApiResponse({ status: 200, schema: paginatedSessionsWithEffortSchema })
  listOwnSessions(@CurrentUser() user: AuthUser, @Query() query: CursorPaginationQueryDto) {
    return this.workoutSessionsService.listOwnSessions(user.id, query);
  }

  @Get('me/workout-sessions/summary')
  @ApiOperation({ summary: 'Counts of completed strength and running sessions' })
  @ApiResponse({ status: 200, schema: workoutSessionsSummarySchema })
  getOwnSessionsSummary(@CurrentUser() user: AuthUser) {
    return this.workoutSessionsService.getOwnSessionsSummary(user.id);
  }

  @Get('me/workout-sessions/:id')
  @ApiOperation({ summary: 'Get details of a specific recorded session' })
  @ApiResponse({ status: 200, schema: sessionWithEffortSchema })
  getOwnSession(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) sessionId: string,
  ) {
    return this.workoutSessionsService.getOwnSessionById(user.id, sessionId);
  }

  @Patch('me/workout-sessions/:id')
  @ApiOperation({ summary: 'Edit startedAt, finishedAt, or feedback within the edit window' })
  @ApiResponse({ status: 200, description: 'Session updated', schema: sessionWithEffortSchema })
  @ApiResponse({ status: 409, description: 'Edit window expired' })
  patchOwnSession(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) sessionId: string,
    @Body() dto: PatchWorkoutSessionDto,
  ) {
    return this.workoutSessionsService.patchOwnSession(user.id, sessionId, dto);
  }

  @Get('students/:id/workout-sessions')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'List workout sessions of a student with an active or paused link' })
  @ApiResponse({ status: 200, schema: paginatedSessionsWithEffortSchema })
  listStudentSessions(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @Query() query: CursorPaginationQueryDto,
  ) {
    return this.workoutSessionsService.listStudentSessions(user.id, studentId, query);
  }
}
