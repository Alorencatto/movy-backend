import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export class DisconnectStravaDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  @Equals(true)
  confirm!: true;
}

export class MatchExternalActivityDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  sessionId!: string;
}

export class ListExternalActivitiesQueryDto {
  @ApiPropertyOptional({ enum: ['strava'] })
  @IsOptional()
  @IsIn(['strava'])
  provider?: 'strava';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  to?: string;

  @ApiPropertyOptional({
    enum: ['UNMATCHED', 'SUGGESTED', 'MATCHED', 'IGNORED'],
  })
  @IsOptional()
  @IsIn(['UNMATCHED', 'SUGGESTED', 'MATCHED', 'IGNORED'])
  matchStatus?: 'UNMATCHED' | 'SUGGESTED' | 'MATCHED' | 'IGNORED';

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  perPage?: number = 20;
}
