import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

export class DeleteAccountDto {
  @ApiProperty({
    description: 'Must match the authenticated user email (case-insensitive)',
    example: 'aluno@example.com',
  })
  @IsString()
  @IsEmail()
  @MinLength(3)
  @MaxLength(255)
  confirmEmail!: string;
}
