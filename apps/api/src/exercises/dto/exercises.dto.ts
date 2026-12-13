import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ExerciseType, MuscleRole } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CursorPaginationQueryDto } from '../../common/pagination/pagination-query.dto';

export class ExerciseMuscleInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  muscleId!: string;

  @ApiProperty({ enum: MuscleRole })
  @IsEnum(MuscleRole)
  role!: MuscleRole;
}

export class CreateExerciseDto {
  @ApiProperty({ example: 'Agachamento Búlgaro', minLength: 2, maxLength: 150 })
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional({ example: 'Mantenha o tronco estável e desça controladamente.' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  instructions?: string;

  @ApiProperty({ example: 'legs', minLength: 2, maxLength: 80 })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  category!: string;

  @ApiProperty({ enum: ExerciseType, example: ExerciseType.REPS })
  @IsEnum(ExerciseType)
  exerciseType!: ExerciseType;

  @ApiPropertyOptional({ type: [ExerciseMuscleInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ExerciseMuscleInputDto)
  muscles?: ExerciseMuscleInputDto[];

  @ApiPropertyOptional({
    example: 'https://youtube.com/watch?v=abc',
    description: 'External https video URL (no upload)',
  })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  videoUrl?: string;

  @ApiPropertyOptional({ type: [String], description: 'Ordered list of authorized media asset IDs' })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  mediaIds?: string[];

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'When set, exercise belongs to the studio library (requires membership)',
  })
  @IsOptional()
  @IsUUID()
  studioId?: string;
}

export class UpdateExerciseDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 150 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  instructions?: string;

  @ApiPropertyOptional({ minLength: 2, maxLength: 80 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  category?: string;

  @ApiPropertyOptional({ enum: ExerciseType })
  @IsOptional()
  @IsEnum(ExerciseType)
  exerciseType?: ExerciseType;

  @ApiPropertyOptional({
    example: 'https://youtube.com/watch?v=abc',
    nullable: true,
    description: 'External https video URL; null clears the field',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  videoUrl?: string | null;

  @ApiPropertyOptional({ type: [ExerciseMuscleInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ExerciseMuscleInputDto)
  muscles?: ExerciseMuscleInputDto[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  mediaIds?: string[];
}

export class ListExercisesQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ description: 'Search by name or instructions, ignoring case and accents' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ description: 'Filter by category' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;

  @ApiPropertyOptional({ enum: ExerciseType })
  @IsOptional()
  @IsEnum(ExerciseType)
  exerciseType?: ExerciseType;

  @ApiPropertyOptional({ description: 'Filter by muscle slug' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  muscle?: string;

  @ApiPropertyOptional({ enum: ['all', 'global', 'mine', 'studio'], default: 'all' })
  @IsOptional()
  @IsIn(['all', 'global', 'mine', 'studio'])
  scope?: 'all' | 'global' | 'mine' | 'studio' = 'all';

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Filter studio library; required when scope=studio',
  })
  @IsOptional()
  @IsUUID()
  studioId?: string;

  @ApiPropertyOptional({
    description:
      'When true, only exercises with ACTIVE exercise media or a videoUrl. When false, only without both.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === true || value === 'true' || value === '1') return true;
    if (value === false || value === 'false' || value === '0') return false;
    return value;
  })
  @IsBoolean()
  hasMedia?: boolean;
}
