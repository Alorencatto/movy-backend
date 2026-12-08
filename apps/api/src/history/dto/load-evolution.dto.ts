import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional } from 'class-validator';

export class LoadEvolutionQueryDto {
  @ApiProperty({ format: 'date-time', example: '2026-01-01T00:00:00.000Z' })
  @IsDateString()
  from!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-01T23:59:59.000Z' })
  @IsDateString()
  to!: string;

  @ApiPropertyOptional({ enum: ['session', 'day', 'week'], default: 'session' })
  @IsOptional()
  @IsIn(['session', 'day', 'week'])
  bucket?: 'session' | 'day' | 'week';
}
