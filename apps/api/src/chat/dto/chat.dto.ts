import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class SendChatMessageDto {
  @ApiProperty({ example: 'Como foi o treino de hoje?', maxLength: 2000 })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  body!: string;
}

export class ReportChatMessageDto {
  @ApiProperty({
    example: 'Conteúdo impróprio ou ofensivo',
    minLength: 1,
    maxLength: 500,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class ReportChatMessageResponseDto {
  @ApiProperty({ example: true })
  reported!: boolean;
}
