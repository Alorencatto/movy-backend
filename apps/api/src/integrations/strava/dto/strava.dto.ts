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

export class ConnectStravaDto {
  @ApiPropertyOptional({ enum: ['app', 'web'], default: 'app' })
  @IsOptional()
  @IsIn(['app', 'web'])
  returnTo?: 'app' | 'web';
}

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

  @ApiProperty({ type: String, nullable: true })
  athleteId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  scope!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  connectedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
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

class StravaSyncRateLimitDetailsDto {
  @ApiProperty({ type: 'integer', minimum: 1, example: 1740 })
  retryAfterSeconds!: number;
}

class StravaSyncRateLimitErrorDto {
  @ApiProperty({ enum: ['RATE_LIMIT_EXCEEDED'] })
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty()
  requestId!: string;

  @ApiPropertyOptional({
    type: StravaSyncRateLimitDetailsDto,
    description: 'Present when the hourly sync cooldown is active',
  })
  details?: StravaSyncRateLimitDetailsDto;
}

export class StravaSyncRateLimitResponseDto {
  @ApiProperty({ type: StravaSyncRateLimitErrorDto })
  error!: StravaSyncRateLimitErrorDto;
}

class ExternalActivitySplitDto {
  @ApiProperty({ type: 'integer' })
  distance!: number;

  @ApiProperty({ type: 'integer' })
  elapsedTime!: number;

  @ApiProperty({ type: 'integer' })
  movingTime!: number;

  @ApiProperty({ type: 'integer', nullable: true })
  paceSecPerKm!: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  avgHr!: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  elevationDiff!: number | null;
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

  @ApiProperty({ type: Number, nullable: true })
  elevationGainM!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  avgSpeedMps!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  avgHeartRate!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  maxHeartRate!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  calories!: number | null;

  @ApiProperty()
  isManual!: boolean;

  @ApiProperty({ type: [ExternalActivitySplitDto] })
  splits!: ExternalActivitySplitDto[];

  @ApiProperty({ enum: ['UNMATCHED', 'SUGGESTED', 'MATCHED', 'IGNORED'] })
  matchStatus!: string;

  @ApiProperty({ type: Number, nullable: true })
  matchConfidence!: number | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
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
