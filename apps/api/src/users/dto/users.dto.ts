import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsUUID, IsString, MaxLength } from 'class-validator';

export class DeleteAccountDto {
  @ApiProperty({
    description: 'Must match the authenticated account email (case-insensitive)',
    example: 'aluno@example.com',
  })
  @IsEmail()
  @IsString()
  @MaxLength(255)
  confirmEmail!: string;
}

export class SetAvatarFromMediaDto {
  @ApiPropertyOptional({
    description: 'Existing owned image media id (alternative to multipart file upload)',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  mediaId?: string;
}
