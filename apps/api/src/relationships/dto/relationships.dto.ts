import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateInvitationDto {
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

  @ApiPropertyOptional({
    description: 'Optional invitee e-mail. Delivery failure does not block invitation creation.',
    example: 'aluno@example.com',
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;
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
