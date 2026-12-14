import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@open-gym/domain';
import type { Response } from 'express';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import { sessionWithEffortSchema } from '../workout-sessions/dto/workout-sessions.dto';
import { SubmitRunSessionDto } from './dto/run-sessions.dto';
import { RunsService } from './runs.service';

@ApiTags('Run Sessions')
@ApiBearerAuth()
@Controller()
export class RunsController {
  constructor(private readonly runsService: RunsService) {}

  @Post('me/run-sessions')
  @ApiOperation({ summary: 'Submit a completed run session (APP or MANUAL)' })
  @ApiResponse({ status: 201, schema: sessionWithEffortSchema })
  @ApiResponse({ status: 200, schema: sessionWithEffortSchema })
  async submit(
    @CurrentUser() user: AuthUser,
    @Body() dto: SubmitRunSessionDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.runsService.submitRunSession(user.id, dto);
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.body;
  }

  @Get('me/run-sessions')
  @ApiOperation({ summary: 'List own run sessions (cursor-paginated, newest finishedAt first)' })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      required: ['items', 'nextCursor'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            required: [
              'id',
              'traineeId',
              'modality',
              'finishedAt',
              'executed',
              'source',
              'distanceMeters',
              'movingSeconds',
              'avgPaceSecPerKm',
            ],
            properties: {
              id: { type: 'string', format: 'uuid' },
              traineeId: { type: 'string', format: 'uuid' },
              workoutId: { type: 'string', format: 'uuid', nullable: true },
              workoutNameSnapshot: { type: 'string' },
              modality: { type: 'string', enum: ['RUNNING'] },
              startedAt: { type: 'string', format: 'date-time' },
              finishedAt: { type: 'string', format: 'date-time' },
              status: { type: 'string' },
              effortRating: { type: 'integer', nullable: true },
              executed: { type: 'boolean', enum: [true] },
              source: {
                type: 'string',
                nullable: true,
                enum: ['APP', 'MANUAL', 'STRAVA'],
              },
              distanceMeters: { type: 'integer', nullable: true },
              movingSeconds: { type: 'integer', nullable: true },
              avgPaceSecPerKm: { type: 'integer', nullable: true },
            },
          },
        },
        nextCursor: { type: 'string', nullable: true },
      },
    },
  })
  listOwn(@CurrentUser() user: AuthUser, @Query() query: CursorPaginationQueryDto) {
    return this.runsService.listOwnRunSessions(user.id, query);
  }

  @Get('me/run-sessions/:id')
  @ApiOperation({ summary: 'Get own run session details' })
  @ApiResponse({ status: 200, schema: sessionWithEffortSchema })
  getOwn(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.runsService.getOwnRunSession(user.id, id);
  }

  @Get('students/:id/run-sessions')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({
    summary: 'List student run sessions (excludes STRAVA-sourced metrics)',
  })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      required: ['items'],
      properties: { items: { type: 'array', items: sessionWithEffortSchema } },
    },
  })
  listStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
  ) {
    return this.runsService.listStudentRunSessions(user.id, studentId);
  }

  @Get('students/:id/run-sessions/:sessionId')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({
    summary:
      'Get student run session detail (same shape as GET /me/run-sessions/:id; omits metrics when source is STRAVA)',
  })
  @ApiResponse({ status: 200, schema: sessionWithEffortSchema })
  getStudentDetail(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
  ) {
    return this.runsService.getStudentRunSession(user.id, studentId, sessionId);
  }
}
