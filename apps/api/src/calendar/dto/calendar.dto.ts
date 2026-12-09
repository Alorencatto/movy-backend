import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InPersonClassStatus } from '@open-gym/domain';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class CreateInPersonClassDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  studentId!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-10T14:00:00.000Z' })
  @IsDateString()
  startsAt!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-10T15:00:00.000Z' })
  @IsDateString()
  endsAt!: string;

  @ApiPropertyOptional({ maxLength: 150 })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  title?: string | null;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string | null;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class PatchInPersonClassDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  studentId?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @ApiPropertyOptional({ enum: Object.values(InPersonClassStatus) })
  @IsOptional()
  @IsEnum(InPersonClassStatus)
  status?: (typeof InPersonClassStatus)[keyof typeof InPersonClassStatus];

  @ApiPropertyOptional({ maxLength: 150, nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(150)
  title?: string | null;

  @ApiPropertyOptional({ maxLength: 200, nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(200)
  location?: string | null;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class ListInPersonClassesQueryDto {
  @ApiProperty({ description: 'Inclusive start date YYYY-MM-DD or ISO datetime' })
  @IsString()
  from!: string;

  @ApiProperty({ description: 'Inclusive end date YYYY-MM-DD or ISO datetime' })
  @IsString()
  to!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  studentId?: string;

  @ApiPropertyOptional({ enum: Object.values(InPersonClassStatus) })
  @IsOptional()
  @IsEnum(InPersonClassStatus)
  status?: (typeof InPersonClassStatus)[keyof typeof InPersonClassStatus];

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ description: 'Opaque pagination cursor' })
  @IsOptional()
  @IsString()
  cursor?: string;
}

export class TrainerCalendarQueryDto {
  @ApiProperty({ description: 'Inclusive start date YYYY-MM-DD', example: '2026-12-01' })
  @IsString()
  from!: string;

  @ApiProperty({ description: 'Inclusive end date YYYY-MM-DD', example: '2026-12-31' })
  @IsString()
  to!: string;
}
