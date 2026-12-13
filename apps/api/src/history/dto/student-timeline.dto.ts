import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional } from 'class-validator';
import { CursorPaginationQueryDto } from '../../common/pagination/pagination-query.dto';

const periodDays = [30, 90, 180] as const;

export class StudentTimelineQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ enum: periodDays, default: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn(periodDays)
  periodDays?: (typeof periodDays)[number] = 90;
}
