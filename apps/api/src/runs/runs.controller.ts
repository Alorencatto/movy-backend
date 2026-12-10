import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@open-gym/domain';
import type { Response } from 'express';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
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
