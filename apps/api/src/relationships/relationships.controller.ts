import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@open-gym/domain';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import {
  AcceptInvitationDto,
  CreateInvitationDto,
  ResendInvitationDto,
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

  @Get('students')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'List active linked students and pending invitations' })
  @ApiResponse({ status: 200, description: 'Paginated active students and pending invitations' })
  listStudents(@CurrentUser() user: AuthUser, @Query() query: CursorPaginationQueryDto) {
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
  @ApiOperation({ summary: 'Get minimal profile of an actively linked student' })
  @ApiResponse({ status: 200, description: 'Minimal student summary' })
  @ApiResponse({ status: 404, description: 'Student not found or link inactive' })
  getStudent(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.relationshipsService.getStudentSummary(user.id, id);
  }

  @Delete('students/:id/link')
  @ApiOperation({ summary: 'End active trainer-student link (trainer or student)' })
  @ApiResponse({ status: 200, description: 'Link ended' })
  endLink(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.relationshipsService.endLink(user.id, id);
  }
}
