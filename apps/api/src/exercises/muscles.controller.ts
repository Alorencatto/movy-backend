import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ExercisesService } from './exercises.service';

@ApiTags('Exercises')
@ApiBearerAuth()
@Controller('muscles')
export class MusclesController {
  constructor(private readonly exercisesService: ExercisesService) {}

  @Get()
  @ApiOperation({ summary: 'List all muscles ordered by name' })
  @ApiResponse({ status: 200, description: 'Muscle catalog for exercise forms' })
  list() {
    return this.exercisesService.listMuscles();
  }
}
