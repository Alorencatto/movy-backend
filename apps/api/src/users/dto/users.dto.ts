import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsOptional,
  IsUUID,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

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

/** CREF format: 4–6 digits, hyphen, G|P, slash, UF (ex.: 123456-G/SP). */
export const CREF_PATTERN = /^[0-9]{4,6}-[GgPp]\/[A-Za-z]{2}$/;

export class UpdateMeDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 120, example: 'Ana Personal' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ example: 'America/Sao_Paulo', maxLength: 64 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({
    nullable: true,
    example: '123456-G/SP',
    description: 'CREF do personal; envie null para limpar',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsString()
  @Matches(CREF_PATTERN, {
    message: 'cref must match ####-G/UF or ####-P/UF (4–6 digits)',
  })
  cref?: string | null;
}
