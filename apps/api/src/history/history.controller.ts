import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { type AuthUser, CurrentUser } from '../common/auth/decorators';
import { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import { HistoryService } from './history.service';

@ApiTags('History')
@ApiBearerAuth()
@Controller('me/exercises')
export class HistoryController {
  constructor(private readonly historyService: HistoryService) {}

  @Get(':id/history')
  @ApiOperation({ summary: 'Get personal execution history and last load for an exercise' })
  @ApiResponse({ status: 200, description: 'Exercise history and last recorded load' })
  getExerciseHistory(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) exerciseId: string,
    @Query() query: CursorPaginationQueryDto,
  ) {
    return this.historyService.getOwnExerciseHistory(user.id, exerciseId, query);
  }
}
