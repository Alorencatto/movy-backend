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

export class StravaStatusResponseDto {
  @ApiProperty()
  connected!: boolean;

  @ApiPropertyOptional({ nullable: true })
  athleteId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  scope!: string | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  connectedAt!: string | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  lastSyncAt!: string | null;

  @ApiProperty({ enum: ['CONNECTED', 'DISCONNECTED', 'EXPIRED', 'REVOKED', 'ERROR'] })
  status!: string;
}

export class StravaConnectResponseDto {
  @ApiProperty()
  authorizationUrl!: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;
}

export class StravaDisconnectResponseDto {
  @ApiProperty({ example: true })
  disconnected!: boolean;
}

export class StravaSyncResponseDto {
  @ApiProperty({ example: true })
  enqueued!: boolean;
}

export class ExternalActivityResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'strava' })
  provider!: string;

  @ApiProperty()
  providerActivityId!: string;

  @ApiProperty({ example: 'Run' })
  sportType!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ format: 'date-time' })
  startedAt!: string;

  @ApiProperty()
  elapsedSeconds!: number;

  @ApiProperty()
  movingSeconds!: number;

  @ApiProperty()
  distanceMeters!: number;

  @ApiPropertyOptional({ nullable: true })
  elevationGainM!: number | null;

  @ApiPropertyOptional({ nullable: true })
  avgSpeedMps!: number | null;

  @ApiPropertyOptional({ nullable: true })
  avgHeartRate!: number | null;

  @ApiPropertyOptional({ nullable: true })
  maxHeartRate!: number | null;

  @ApiPropertyOptional({ nullable: true })
  calories!: number | null;

  @ApiProperty()
  isManual!: boolean;

  @ApiProperty({ isArray: true, type: Object })
  splits!: unknown[];

  @ApiProperty({ enum: ['UNMATCHED', 'SUGGESTED', 'MATCHED', 'IGNORED'] })
  matchStatus!: string;

  @ApiPropertyOptional({ nullable: true })
  matchConfidence!: number | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  matchedSessionId!: string | null;

  @ApiProperty({ format: 'date-time' })
  fetchedAt!: string;

  @ApiProperty({ example: 'Powered by Strava' })
  attribution!: string;
}

export class ExternalActivitiesListResponseDto {
  @ApiProperty({ type: [ExternalActivityResponseDto] })
  items!: ExternalActivityResponseDto[];

  @ApiProperty()
  page!: number;

  @ApiProperty()
  perPage!: number;

  @ApiProperty()
  total!: number;
}
