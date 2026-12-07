import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { type AuthUser, CurrentUser } from '../common/auth/decorators';
import { CreateExerciseDto, ListExercisesQueryDto, UpdateExerciseDto } from './dto/exercises.dto';
import { ExercisesService } from './exercises.service';

@ApiTags('Exercises')
@ApiBearerAuth()
@Controller('exercises')
export class ExercisesController {
  constructor(private readonly exercisesService: ExercisesService) {}

  @Get()
  @ApiOperation({ summary: 'Search available global and private exercises' })
  @ApiResponse({ status: 200, description: 'Paginated exercises list' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListExercisesQueryDto) {
    return this.exercisesService.listExercises(user.id, query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a private exercise' })
  @ApiResponse({ status: 201, description: 'Exercise created' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateExerciseDto) {
    return this.exercisesService.createExercise(user.id, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a private exercise owned by the authenticated user' })
  @ApiResponse({ status: 200, description: 'Exercise updated' })
  @ApiResponse({ status: 403, description: 'Global exercise cannot be edited' })
  @ApiResponse({ status: 404, description: 'Exercise not found' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateExerciseDto,
  ) {
    return this.exercisesService.updateExercise(user.id, id, dto);
  }
}
