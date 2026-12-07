import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class CreateShareLinkDto {
  @ApiPropertyOptional({
    description: 'Optional link validity in hours (1 to 8760)',
    minimum: 1,
    maximum: 8760,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8760)
  expiresInHours?: number;
}
