import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@open-gym/domain';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import {
  AddStudioMemberDto,
  CreateStudioDto,
  CreateStudioStudentInvitationDto,
  ListStudioStudentsQueryDto,
  UpdateStudioDto,
  UpdateStudioMemberDto,
  UpdateStudioStudentDto,
} from './dto/studios.dto';
import { StudiosService } from './studios.service';

@ApiTags('Studios')
@ApiBearerAuth()
@Controller('studios')
export class StudiosController {
  constructor(private readonly studiosService: StudiosService) {}

  @Post()
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Create a studio and become OWNER' })
  @ApiResponse({ status: 201, description: 'Studio created' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateStudioDto) {
    return this.studiosService.createStudio(user.id, dto);
  }

  @Get('me')
  @ApiOperation({ summary: 'List studios for the authenticated user' })
  @ApiResponse({ status: 200, description: 'Studios membership list' })
  listMine(@CurrentUser() user: AuthUser) {
    return this.studiosService.listMyStudios(user.id);
  }

  @Patch(':id')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Update studio name/status (OWNER/ADMIN)' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStudioDto,
  ) {
    return this.studiosService.updateStudio(user.id, id, dto);
  }

  @Get(':id/members')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'List studio members' })
  listMembers(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.studiosService.listMembers(user.id, id);
  }

  @Post(':id/members')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Add a coach/admin to the studio (OWNER/ADMIN)' })
  addMember(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddStudioMemberDto,
  ) {
    return this.studiosService.addMember(user.id, id, dto);
  }

  @Patch(':id/members/:userId')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Update or remove a studio membership (OWNER/ADMIN)' })
  updateMember(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateStudioMemberDto,
  ) {
    return this.studiosService.updateMember(user.id, id, userId, dto);
  }

  @Post(':id/students/invitations')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Invite a student to the studio' })
  inviteStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateStudioStudentInvitationDto,
  ) {
    return this.studiosService.createStudentInvitation(user.id, id, dto);
  }

  @Get(':id/students')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'List studio students (COACH sees only own)' })
  listStudents(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListStudioStudentsQueryDto,
  ) {
    return this.studiosService.listStudents(user.id, id, query);
  }

  @Patch(':id/students/:studentId')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Update primary coach or status (OWNER/ADMIN)' })
  updateStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Body() dto: UpdateStudioStudentDto,
  ) {
    return this.studiosService.updateStudent(user.id, id, studentId, dto);
  }

  @Post(':id/migrate-my-students')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Migrate OWNER active links into StudioStudent (idempotent)' })
  migrateMyStudents(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.studiosService.migrateMyStudents(user.id, id);
  }

  @Get(':id/dashboard')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Studio dashboard aggregates' })
  dashboard(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.studiosService.getDashboard(user.id, id);
  }
}
