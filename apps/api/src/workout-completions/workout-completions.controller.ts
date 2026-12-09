import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@open-gym/domain';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import { MarkWorkoutCompletionDto } from './dto/workout-completions.dto';
import { WorkoutCompletionsService } from './workout-completions.service';

@ApiTags('Workout Completions')
@ApiBearerAuth()
@Controller()
export class WorkoutCompletionsController {
  constructor(private readonly workoutCompletionsService: WorkoutCompletionsService) {}

  @Post('me/workout-completions')
  @ApiOperation({
    summary: 'Quick-check a STRENGTH or RUNNING workout as done for a calendar day (trainee)',
  })
  @ApiResponse({ status: 201, description: 'Completion created' })
  @ApiResponse({ status: 200, description: 'Completion already existed (updated)' })
  markOwn(@CurrentUser() user: AuthUser, @Body() dto: MarkWorkoutCompletionDto) {
    return this.workoutCompletionsService.markOwn(user.id, dto);
  }

  @Delete('me/workout-completions/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a quick-check completion (trainee)' })
  @ApiResponse({ status: 200, description: 'Completion deleted' })
  unmarkOwn(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.workoutCompletionsService.unmarkOwn(user.id, id);
  }

  @Post('students/:id/workout-completions')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({
    summary: 'Quick-check a linked student workout as done for a calendar day (personal)',
  })
  @ApiResponse({ status: 201, description: 'Completion created' })
  markForStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @Body() dto: MarkWorkoutCompletionDto,
  ) {
    return this.workoutCompletionsService.markForStudent(user.id, studentId, dto);
  }

  @Delete('students/:studentId/workout-completions/:id')
  @Roles(UserRole.PERSONAL)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a student quick-check completion (personal)' })
  @ApiResponse({ status: 200, description: 'Completion deleted' })
  unmarkForStudent(
    @CurrentUser() user: AuthUser,
    @Param('studentId', new ParseUUIDPipe()) studentId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.workoutCompletionsService.unmarkForStudent(user.id, studentId, id);
  }
}
