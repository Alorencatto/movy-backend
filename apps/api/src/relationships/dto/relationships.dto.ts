import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StudentGoal } from '@prisma/client';
import { Transform } from 'class-transformer';
import { CursorPaginationQueryDto } from '../../common/pagination/pagination-query.dto';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const studentStatuses = ['ACTIVE', 'INACTIVE'] as const;
const studentFilters = [...studentStatuses, 'ALL'] as const;

export class ListStudentsQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ enum: studentFilters, default: 'ACTIVE' })
  @IsOptional()
  @IsIn(studentFilters)
  status?: (typeof studentFilters)[number];
}

export class UpdateStudentDto {
  @ApiPropertyOptional({ nullable: true, minLength: 1, maxLength: 150 })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  name?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '+5511999998888' })
  @IsOptional()
  @Matches(/^\+[1-9]\d{1,14}$/)
  whatsapp?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  @IsOptional()
  @Matches(/^(?!0000)\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  birthDate?: string | null;

  @ApiPropertyOptional({ enum: StudentGoal, nullable: true })
  @IsOptional()
  @IsEnum(StudentGoal)
  goal?: StudentGoal | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  goalNotes?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Trainer-managed contact e-mail; does not change the student login.',
    example: 'aluno@example.com',
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string | null;
}

export class CreateInvitationDto extends UpdateStudentDto {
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

export class AcceptInvitationDto {
  @ApiProperty({ description: 'High-entropy invitation secret token' })
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  token!: string;
}

export class ResendInvitationDto {
  @ApiPropertyOptional({
    description: 'Required when the invitation has no inviteeEmail yet',
    example: 'aluno@example.com',
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;
}

export class StudentStatusDto {
  @ApiProperty({ enum: studentStatuses })
  status!: (typeof studentStatuses)[number];
}

class StudentAvatarDto {
  @ApiProperty({ format: 'uuid' })
  mediaId!: string;

  @ApiProperty()
  mimeType!: string;

  @ApiProperty()
  path!: string;

  @ApiProperty()
  url!: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;
}

class StudentProfileDto extends StudentStatusDto {
  @ApiProperty({ format: 'uuid' })
  linkId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true, format: 'email' })
  email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  whatsapp!: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'date' })
  birthDate!: string | null;

  @ApiProperty({ enum: StudentGoal, nullable: true })
  goal!: StudentGoal | null;

  @ApiProperty({ type: String, nullable: true })
  goalNotes!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastWorkoutAt!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  daysSinceLastWorkout!: number | null;

  @ApiProperty({ type: StudentAvatarDto, nullable: true })
  avatar!: StudentAvatarDto | null;
}

export class StudentDetailDto extends StudentProfileDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date-time' })
  linkedAt!: string;
}

class StudentListItemDto extends StudentProfileDto {
  @ApiProperty({ format: 'uuid' })
  studentId!: string;

  @ApiProperty({ format: 'date-time' })
  acceptedAt!: string;
}

class PendingInvitationDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Guest name from invitation creation' })
  name!: string | null;

  @ApiProperty({ enum: StudentGoal, nullable: true })
  goal!: StudentGoal | null;

  @ApiProperty({ enum: ['PENDING'], description: 'Always PENDING in this listing' })
  status!: 'PENDING';

  @ApiProperty({ type: String, format: 'email', nullable: true })
  inviteeEmail!: string | null;

  @ApiProperty({ enum: ['SKIPPED', 'PENDING', 'SENT', 'FAILED'] })
  emailDeliveryStatus!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastEmailSentAt!: string | null;
}

export class ListStudentsResponseDto {
  @ApiProperty({ type: [StudentListItemDto] })
  items!: StudentListItemDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;

  @ApiProperty({ type: [PendingInvitationDto] })
  pendingInvitations!: PendingInvitationDto[];
}
