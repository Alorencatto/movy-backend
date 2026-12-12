import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class CreateShareLinkDto {
  @ApiPropertyOptional({
    description: 'Optional link validity in hours (1 to 8760)',
    minimum: 1,
    maximum: 8760,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8760)
  expiresInHours?: number;
}

export class PublicPlannedSetResponseDto {
  @ApiProperty()
  position!: number;

  @ApiProperty({ enum: ['WORK', 'WARMUP', 'DROP'] })
  type!: string;

  @ApiPropertyOptional({ nullable: true })
  targetReps!: number | null;

  @ApiPropertyOptional({ nullable: true })
  targetSeconds!: number | null;

  @ApiPropertyOptional({ nullable: true })
  targetLoadKg!: number | null;

  @ApiPropertyOptional({ nullable: true })
  restSeconds!: number | null;
}

export class PublicExerciseMediaDto {
  @ApiProperty({ enum: ['IMAGE', 'VIDEO'] })
  kind!: 'IMAGE' | 'VIDEO';

  @ApiProperty()
  url!: string;

  @ApiProperty({ type: String, nullable: true })
  thumbnailUrl!: string | null;

  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;
}

export class PublicExerciseResponseDto {
  @ApiProperty()
  name!: string;

  @ApiProperty()
  category!: string;

  @ApiProperty({ enum: ['REPS', 'TIME', 'BODYWEIGHT', 'DISTANCE'] })
  exerciseType!: string;

  @ApiProperty()
  position!: number;

  @ApiPropertyOptional({ nullable: true })
  restSeconds!: number | null;

  @ApiProperty({ type: String, nullable: true, maxLength: 16 })
  groupKey!: string | null;

  @ApiProperty({ type: [PublicExerciseMediaDto] })
  media!: PublicExerciseMediaDto[];

  @ApiPropertyOptional({ nullable: true })
  notes!: string | null;

  @ApiProperty({ type: [PublicPlannedSetResponseDto] })
  plannedSets!: PublicPlannedSetResponseDto[];
}

export class PublicWorkoutSegmentResponseDto {
  @ApiProperty()
  position!: number;

  @ApiProperty({ enum: ['WARMUP', 'WORK', 'RECOVERY', 'COOLDOWN', 'REPEAT_GROUP'] })
  role!: string;

  @ApiPropertyOptional({ nullable: true })
  repeatCount!: number | null;

  @ApiPropertyOptional({ nullable: true })
  targetDistanceMeters!: number | null;

  @ApiPropertyOptional({ nullable: true })
  targetDurationSeconds!: number | null;

  @ApiPropertyOptional({ nullable: true })
  targetPaceSecPerKmMin!: number | null;

  @ApiPropertyOptional({ nullable: true })
  targetPaceSecPerKmMax!: number | null;

  @ApiPropertyOptional({ nullable: true })
  notes!: string | null;

  @ApiProperty({ type: () => [PublicWorkoutSegmentResponseDto] })
  children!: PublicWorkoutSegmentResponseDto[];
}

export class PublicWorkoutResponseDto {
  @ApiProperty()
  name!: string;

  @ApiProperty()
  position!: number;

  @ApiProperty({ enum: ['STRENGTH', 'RUNNING'] })
  modality!: string;

  @ApiPropertyOptional({
    enum: ['EASY', 'TEMPO', 'INTERVAL', 'LONG', 'RECOVERY', 'CUSTOM'],
    nullable: true,
  })
  runType!: string | null;

  @ApiProperty({
    description:
      'Server-computed estimated duration in minutes from prescribed content (BUG-03).',
    example: 42,
  })
  estimatedDurationMinutes!: number;

  @ApiProperty({ type: [PublicExerciseResponseDto] })
  exercises!: PublicExerciseResponseDto[];

  @ApiProperty({ type: [PublicWorkoutSegmentResponseDto] })
  segments!: PublicWorkoutSegmentResponseDto[];
}

export class PublicRoutineResponseDto {
  @ApiProperty()
  routineName!: string;

  @ApiProperty()
  revision!: number;

  @ApiProperty({ type: [PublicWorkoutResponseDto] })
  workouts!: PublicWorkoutResponseDto[];
}
