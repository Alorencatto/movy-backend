import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@open-gym/domain';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import {
  AcceptInvitationDto,
  CreateInvitationDto,
  ListStudentsQueryDto,
  ListStudentsResponseDto,
  ResendInvitationDto,
  StudentDetailDto,
  StudentStatusDto,
  UpdateStudentDto,
} from './dto/relationships.dto';
import { RelationshipsService } from './relationships.service';

@ApiTags('Relationships')
@ApiBearerAuth()
@Controller()
export class RelationshipsController {
  constructor(private readonly relationshipsService: RelationshipsService) {}

  @Get('me/trainers')
  @ApiOperation({ summary: 'List active trainers linked to the authenticated student' })
  @ApiResponse({ status: 200, description: 'Active trainer links for the current user' })
  listMyTrainers(@CurrentUser() user: AuthUser) {
    return this.relationshipsService.listMyTrainers(user.id);
  }

  @Get('me/portfolio')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({
    summary: 'Portfolio health for the home screen (counters + actionable alerts)',
    description:
      'stalled = active students with no finished session in the last 7 days (or never). Uses finishedAt, not sync time.',
  })
  @ApiResponse({ status: 200, description: 'Portfolio totals and prioritized alerts' })
  getPortfolio(@CurrentUser() user: AuthUser) {
    return this.relationshipsService.getPortfolio(user.id);
  }

  @Get('students')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'List linked students by status and pending invitations' })
  @ApiResponse({ status: 200, type: ListStudentsResponseDto })
  listStudents(@CurrentUser() user: AuthUser, @Query() query: ListStudentsQueryDto) {
    return this.relationshipsService.listStudentsAndInvitations(user.id, query);
  }

  @Post('invitations')
  @Roles(UserRole.PERSONAL)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create single-use student invitation and return token once' })
  @ApiResponse({ status: 201, description: 'Invitation created' })
  createInvitation(@CurrentUser() user: AuthUser, @Body() dto: CreateInvitationDto) {
    return this.relationshipsService.createInvitation(user.id, dto);
  }

  @Post('invitations/accept')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Accept invitation token and create active trainer-student link' })
  @ApiResponse({ status: 200, description: 'Invitation accepted and link created' })
  @ApiResponse({ status: 409, description: 'Invitation expired, revoked, already used, or already linked' })
  acceptInvitation(@CurrentUser() user: AuthUser, @Body() dto: AcceptInvitationDto) {
    return this.relationshipsService.acceptInvitation(user.id, dto);
  }

  @Post('invitations/:id/resend')
  @Roles(UserRole.PERSONAL)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Rotate invitation token and resend e-mail (failure does not remove invitation)',
  })
  @ApiResponse({ status: 200, description: 'Invitation resent with a new token' })
  @ApiResponse({ status: 409, description: 'Invitation expired, revoked, or already used' })
  resendInvitation(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ResendInvitationDto,
  ) {
    return this.relationshipsService.resendInvitation(user.id, id, dto);
  }

  @Delete('invitations/:id')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Revoke a pending invitation created by the trainer' })
  @ApiResponse({ status: 200, description: 'Invitation revoked' })
  revokeInvitation(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.relationshipsService.revokeInvitation(user.id, id);
  }

  @Get('students/:id')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Get the trainer-managed profile of a linked student' })
  @ApiResponse({ status: 200, type: StudentDetailDto })
  @ApiResponse({ status: 404, description: 'Student not found or link ended' })
  getStudent(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.relationshipsService.getStudentSummary(user.id, id);
  }

  @Patch('students/:id')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Update the trainer-managed student profile' })
  @ApiResponse({ status: 200, type: StudentDetailDto })
  @ApiResponse({ status: 404, description: 'Student not found or link ended' })
  updateStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateStudentDto,
  ) {
    return this.relationshipsService.updateStudent(user.id, id, dto);
  }

  @Post('students/:id/deactivate')
  @Roles(UserRole.PERSONAL)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pause a student link while preserving its history' })
  @ApiResponse({ status: 200, type: StudentStatusDto })
  @ApiResponse({ status: 404, description: 'Student not found or link ended' })
  deactivateStudent(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.relationshipsService.setStudentStatus(user.id, id, 'INACTIVE');
  }

  @Post('students/:id/activate')
  @Roles(UserRole.PERSONAL)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reactivate a paused student link' })
  @ApiResponse({ status: 200, type: StudentStatusDto })
  @ApiResponse({ status: 404, description: 'Student not found or link ended' })
  activateStudent(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.relationshipsService.setStudentStatus(user.id, id, 'ACTIVE');
  }

  @Delete('students/:id/link')
  @ApiOperation({ summary: 'End trainer-student link (trainer or student)' })
  @ApiResponse({ status: 200, description: 'Link ended' })
  endLink(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.relationshipsService.endLink(user.id, id);
  }
}
