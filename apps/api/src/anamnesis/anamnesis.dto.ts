import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const activityLevels = ['SEDENTARY', 'LIGHT', 'MODERATE', 'ACTIVE', 'VERY_ACTIVE'] as const;
type ActivityLevel = (typeof activityLevels)[number];

export class ParqAnswersDto {
  @ApiProperty()
  @IsBoolean()
  chestPain!: boolean;

  @ApiProperty()
  @IsBoolean()
  dizziness!: boolean;

  @ApiProperty()
  @IsBoolean()
  boneOrJoint!: boolean;

  @ApiProperty()
  @IsBoolean()
  bloodPressureMeds!: boolean;

  @ApiProperty()
  @IsBoolean()
  otherReason!: boolean;
}

export class SaveAnamnesisDto {
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: 300 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(300)
  heightCm?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: 700 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(700)
  weightKg?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  injuries?: string | null;

  @ApiPropertyOptional({ type: [String], maxItems: 30, example: ['HYPERTENSION'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  @Matches(/^[A-Z][A-Z0-9_]*$/, { each: true })
  conditions?: string[];

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  medications?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  surgeries?: string | null;

  @ApiPropertyOptional({ enum: activityLevels, nullable: true })
  @IsOptional()
  @IsIn(activityLevels)
  activityLevel?: ActivityLevel | null;

  @ApiPropertyOptional({ type: () => ParqAnswersDto, nullable: true })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ParqAnswersDto)
  parqAnswers?: ParqAnswersDto | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class AnamnesisResponseDto {
  @ApiProperty({ type: Number, nullable: true })
  heightCm!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  weightKg!: number | null;

  @ApiProperty({ type: String, nullable: true })
  injuries!: string | null;

  @ApiProperty({ type: [String] })
  conditions!: string[];

  @ApiProperty({ type: String, nullable: true })
  medications!: string | null;

  @ApiProperty({ type: String, nullable: true })
  surgeries!: string | null;

  @ApiProperty({ enum: activityLevels, nullable: true })
  activityLevel!: ActivityLevel | null;

  @ApiProperty({ type: () => ParqAnswersDto, nullable: true })
  parqAnswers!: ParqAnswersDto | null;

  @ApiProperty({ type: String, nullable: true })
  notes!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  updatedBy!: string;
}
