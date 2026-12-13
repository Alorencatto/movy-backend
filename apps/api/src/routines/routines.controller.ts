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
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@open-gym/domain';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import {
  ApplyRoutineTemplateDto,
  CopyRoutineDto,
  CreateRoutineDto,
  DuplicateWorkoutDto,
  RenameRoutineTemplateDto,
  ReplaceRoutineDto,
  ListRoutinesQueryDto,
  RoutineStatusResponseDto,
} from './dto/routines.dto';
import { RoutinesService } from './routines.service';

@ApiTags('Routines')
@ApiBearerAuth()
@Controller()
export class RoutinesController {
  constructor(private readonly routinesService: RoutinesService) {}

  @Get('me/routines')
  @ApiOperation({ summary: 'List ASSIGNED routines owned by or assigned to the authenticated user' })
  listOwn(@CurrentUser() user: AuthUser, @Query() query: ListRoutinesQueryDto) {
    return this.routinesService.listOwnRoutines(user.id, query);
  }

  @Get('routines')
  @ApiOperation({ summary: 'List authored routines and visible assigned routines' })
  listRoutines(@CurrentUser() user: AuthUser, @Query() query: ListRoutinesQueryDto) {
    return this.routinesService.listOwnRoutines(user.id, query, true);
  }

  @Post('me/routines')
  @ApiOperation({ summary: 'Create a self-authored ASSIGNED routine' })
  @ApiResponse({ status: 201, description: 'Routine created' })
  createOwn(@CurrentUser() user: AuthUser, @Body() dto: CreateRoutineDto) {
    return this.routinesService.createRoutine(user.id, user.id, dto);
  }

  @Get('me/routine-templates')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({
    summary: 'List TEMPLATE routines (Movy system, own, and studio libraries)',
    description: 'Use scope=system|mine|studio|all to filter. System templates are read-only.',
  })
  listTemplates(@CurrentUser() user: AuthUser, @Query() query: ListRoutinesQueryDto) {
    return this.routinesService.listTemplates(user.id, query);
  }

  @Post('routine-templates/:id/apply')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Apply a TEMPLATE routine to an actively linked student as DRAFT' })
  @ApiResponse({ status: 201, description: 'Assigned draft created from template' })
  applyTemplate(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ApplyRoutineTemplateDto,
  ) {
    return this.routinesService.applyTemplate(user.id, id, dto);
  }

  @Patch('routine-templates/:id')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Rename a TEMPLATE owned by the authenticated personal (name only)' })
  @ApiResponse({ status: 200, description: 'Template renamed' })
  @ApiResponse({ status: 404, description: 'Template not found or owned by another author' })
  renameTemplate(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RenameRoutineTemplateDto,
  ) {
    return this.routinesService.renameTemplate(user.id, id, dto);
  }

  @Delete('routine-templates/:id')
  @Roles(UserRole.PERSONAL)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Delete a TEMPLATE owned by the authenticated personal',
    description:
      'Hard-deletes the template only. Assigned student plans previously applied from it are untouched.',
  })
  @ApiResponse({ status: 200, description: 'Template deleted' })
  @ApiResponse({ status: 404, description: 'Template not found or owned by another author' })
  deleteTemplate(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.routinesService.deleteTemplate(user.id, id);
  }

  @Get('students/:id/routines')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'List routines authored by the trainer for an actively linked student' })
  listStudentRoutines(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @Query() query: ListRoutinesQueryDto,
  ) {
    return this.routinesService.listStudentRoutines(user.id, studentId, query);
  }

  @Post('students/:id/routines')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Create a routine for an actively linked student' })
  @ApiResponse({ status: 201, description: 'Routine created for student' })
  createStudentRoutine(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @Body() dto: CreateRoutineDto,
  ) {
    return this.routinesService.createRoutine(user.id, studentId, dto);
  }

  @Get('routines/:id')
  @ApiOperation({ summary: 'Read full routine plan if authorized' })
  getRoutine(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.routinesService.getRoutineById(user.id, id);
  }

  @Put('routines/:id')
  @ApiOperation({ summary: 'Upsert routine plan using baseRevision optimistic lock' })
  @ApiResponse({ status: 200, description: 'Routine updated and revision incremented' })
  @ApiResponse({ status: 409, description: 'Revision conflict' })
  replaceRoutine(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReplaceRoutineDto,
  ) {
    return this.routinesService.replaceRoutine(user.id, id, dto);
  }

  @Post('routines/:id/copy')
  @ApiOperation({
    summary: 'Copy a routine (duplicate, copy to student, or save as TEMPLATE)',
  })
  @ApiResponse({ status: 201, description: 'Routine copied' })
  copyRoutine(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CopyRoutineDto,
  ) {
    return this.routinesService.copyRoutine(user.id, id, dto);
  }

  @Post('routines/:routineId/workouts/:workoutId/duplicate')
  @ApiOperation({
    summary: 'Duplicate a workout inside the same routine (append at the end)',
  })
  @ApiResponse({ status: 201, description: 'Routine updated with cloned workout; revision incremented' })
  @ApiResponse({ status: 403, description: 'System template cannot be edited' })
  @ApiResponse({ status: 404, description: 'Routine or workout not found' })
  duplicateWorkout(
    @CurrentUser() user: AuthUser,
    @Param('routineId', new ParseUUIDPipe()) routineId: string,
    @Param('workoutId', new ParseUUIDPipe()) workoutId: string,
    @Body() dto: DuplicateWorkoutDto,
  ) {
    return this.routinesService.duplicateWorkout(user.id, routineId, workoutId, dto);
  }

  @Post('routines/:id/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Activate ASSIGNED routine for its trainee' })
  @ApiResponse({ status: 200, type: RoutineStatusResponseDto })
  activateRoutine(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.routinesService.activateRoutine(user.id, id);
  }

  @Post('routines/:id/archive')
  @HttpCode(HttpStatus.OK)
  @ApiResponse({ status: 200, type: RoutineStatusResponseDto })
  archiveRoutine(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.routinesService.setArchived(user.id, id, true);
  }

  @Post('routines/:id/unarchive')
  @HttpCode(HttpStatus.OK)
  @ApiResponse({ status: 200, type: RoutineStatusResponseDto })
  unarchiveRoutine(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.routinesService.setArchived(user.id, id, false);
  }
}
