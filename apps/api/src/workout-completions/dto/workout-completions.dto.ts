import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class MarkWorkoutCompletionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  workoutId!: string;

  @ApiProperty({
    description: 'Local calendar day YYYY-MM-DD',
    example: '2026-12-09',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'completedOn must be YYYY-MM-DD' })
  completedOn!: string;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}
