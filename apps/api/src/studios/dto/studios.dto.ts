import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StudioMemberRole, StudioStatus, StudioStudentStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { CursorPaginationQueryDto } from '../../common/pagination/pagination-query.dto';

export class CreateStudioDto {
  @ApiProperty({ example: 'Studio Movy Centro', minLength: 2, maxLength: 150 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;
}

export class UpdateStudioDto {
  @ApiPropertyOptional({ example: 'Studio Movy Centro', minLength: 2, maxLength: 150 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional({ enum: StudioStatus })
  @IsOptional()
  @IsEnum(StudioStatus)
  status?: StudioStatus;
}

export class AddStudioMemberDto {
  @ApiPropertyOptional({
    description: 'Existing user id to add as coach/admin',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional({
    description: 'Email of an existing PERSONAL account to add',
    example: 'coach@example.com',
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({ enum: StudioMemberRole, default: StudioMemberRole.COACH })
  @IsOptional()
  @IsEnum(StudioMemberRole)
  role?: StudioMemberRole;
}

export class UpdateStudioMemberDto {
  @ApiPropertyOptional({ enum: StudioMemberRole })
  @IsOptional()
  @IsEnum(StudioMemberRole)
  role?: StudioMemberRole;

  @ApiPropertyOptional({
    description: 'When true, removes the membership',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  remove?: boolean;
}

const studioStudentFilters = ['ACTIVE', 'INACTIVE', 'ENDED', 'ALL'] as const;

export class ListStudioStudentsQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ enum: studioStudentFilters, default: 'ACTIVE' })
  @IsOptional()
  @IsIn(studioStudentFilters)
  status?: (typeof studioStudentFilters)[number];

  @ApiPropertyOptional({ format: 'uuid', description: 'Filter by primary coach (OWNER/ADMIN only)' })
  @IsOptional()
  @IsUUID()
  coachId?: string;
}

export class CreateStudioStudentInvitationDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  primaryCoachId?: string;

  @ApiPropertyOptional({ nullable: true, minLength: 1, maxLength: 150 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  name?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'aluno@example.com' })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string | null;

  @ApiPropertyOptional({
    description: 'Invitation validity duration in hours (1 to 720)',
    minimum: 1,
    maximum: 720,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  expiresInHours?: number;
}

export class UpdateStudioStudentDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  primaryCoachId?: string;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';
}
