import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class SubmitRunSegmentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(500)
  position!: number;

  @ApiProperty({ example: 'LAP' })
  @IsString()
  @MinLength(1)
  @MaxLength(24)
  kind!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  targetSegmentId?: string | null;

  @ApiPropertyOptional({ example: 1000, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  distanceMeters?: number | null;

  @ApiPropertyOptional({ example: 300, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  durationSeconds?: number | null;

  @ApiPropertyOptional({ example: 330, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  avgPaceSecPerKm?: number | null;

  @ApiPropertyOptional({ example: 145, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  avgHeartRate?: number | null;

  @ApiPropertyOptional({ example: 160, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  maxHeartRate?: number | null;

  @ApiPropertyOptional({ example: 5, nullable: true })
  @IsOptional()
  @IsInt()
  elevationGainM?: number | null;
}

export class SubmitRunRouteDto {
  @ApiProperty({
    description: 'Google encoded polyline (precision 5)',
    example: '_p~iF~ps|U_ulLnnqC_mqNvxq`@',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(200000)
  polyline!: string;

  @ApiPropertyOptional({
    description: 'Meters trimmed from start/end on client for privacy',
    example: 200,
    minimum: 0,
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50000)
  trimmedMeters?: number | null;
}

export class SubmitRunSessionDto {
  @ApiProperty({ format: 'uuid', description: 'Client-generated UUID for idempotent submission' })
  @IsUUID()
  id!: string;

  @ApiProperty({ enum: ['APP', 'MANUAL'] })
  @IsIn(['APP', 'MANUAL'])
  source!: 'APP' | 'MANUAL';

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  workoutId?: string | null;

  @ApiPropertyOptional({ example: 1, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  routineRevision?: number | null;

  @ApiProperty({ example: 'Corrida fácil' })
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  workoutNameSnapshot!: string;

  @ApiProperty({ format: 'date-time' })
  @IsDateString()
  startedAt!: string;

  @ApiProperty({ format: 'date-time' })
  @IsDateString()
  finishedAt!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  feedback?: string | null;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 10, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  effortRating?: number | null;

  @ApiProperty({ example: 5000 })
  @IsInt()
  @Min(0)
  distanceMeters!: number;

  @ApiProperty({ example: 1500 })
  @IsInt()
  @Min(0)
  movingSeconds!: number;

  @ApiProperty({ example: 1600 })
  @IsInt()
  @Min(0)
  elapsedSeconds!: number;

  @ApiPropertyOptional({ example: 300, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  avgPaceSecPerKm?: number | null;

  @ApiPropertyOptional({ example: 280, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  bestPaceSecPerKm?: number | null;

  @ApiPropertyOptional({ example: 145, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  avgHeartRate?: number | null;

  @ApiPropertyOptional({ example: 170, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  maxHeartRate?: number | null;

  @ApiPropertyOptional({ example: 40, nullable: true })
  @IsOptional()
  @IsInt()
  elevationGainM?: number | null;

  @ApiPropertyOptional({ example: 350, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  calories?: number | null;

  @ApiPropertyOptional({ type: [SubmitRunSegmentDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SubmitRunSegmentDto)
  segments?: SubmitRunSegmentDto[];

  @ApiPropertyOptional({ type: SubmitRunRouteDto, nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => SubmitRunRouteDto)
  route?: SubmitRunRouteDto | null;
}
