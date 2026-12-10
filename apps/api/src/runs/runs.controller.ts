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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@open-gym/domain';
import type { Response } from 'express';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import { SubmitRunSessionDto } from './dto/run-sessions.dto';
import { RunsService } from './runs.service';

@ApiTags('Run Sessions')
@ApiBearerAuth()
@Controller()
export class RunsController {
  constructor(private readonly runsService: RunsService) {}

  @Post('me/run-sessions')
  @ApiOperation({ summary: 'Submit a completed run session (APP or MANUAL)' })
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
  getStudentDetail(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
  ) {
    return this.runsService.getStudentRunSession(user.id, studentId, sessionId);
  }
}
