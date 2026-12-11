import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@open-gym/domain';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import { CalendarService } from './calendar.service';
import {
  CreateInPersonClassDto,
  ListInPersonClassesQueryDto,
  PatchInPersonClassDto,
  TrainerCalendarQueryDto,
} from './dto/calendar.dto';

@ApiTags('Calendar')
@ApiBearerAuth()
@Controller()
export class CalendarController {
  constructor(private readonly calendarService: CalendarService) {}

  @Get('me/calendar')
  @Roles(UserRole.PERSONAL, UserRole.TRAINEE)
  @ApiOperation({
    summary:
      'Aggregated calendar for PERSONAL and/or TRAINEE: in-person classes + proposed workouts from ACTIVE plans',
  })
  @ApiResponse({ status: 200, description: 'Calendar days in user timezone with item scope' })
  @ApiResponse({ status: 400, description: 'Invalid or too large from/to window' })
  getCalendar(@CurrentUser() user: AuthUser, @Query() query: TrainerCalendarQueryDto) {
    return this.calendarService.getCalendar(user, query);
  }

  @Post('me/in-person-classes')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Schedule an in-person class with a linked student' })
  @ApiResponse({ status: 201, description: 'In-person class created' })
  @ApiResponse({ status: 404, description: 'Student link not found' })
  createInPersonClass(@CurrentUser() user: AuthUser, @Body() dto: CreateInPersonClassDto) {
    return this.calendarService.createInPersonClass(user.id, dto);
  }

  @Get('me/in-person-classes')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'List in-person classes in a date range' })
  @ApiResponse({ status: 200, description: 'Paginated in-person classes' })
  listInPersonClasses(@CurrentUser() user: AuthUser, @Query() query: ListInPersonClassesQueryDto) {
    return this.calendarService.listInPersonClasses(user.id, query);
  }

  @Get('me/in-person-classes/:id')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Get a single in-person class' })
  @ApiResponse({ status: 200, description: 'In-person class detail' })
  @ApiResponse({ status: 404, description: 'Not found' })
  getInPersonClass(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.calendarService.getInPersonClass(user.id, id);
  }

  @Patch('me/in-person-classes/:id')
  @Roles(UserRole.PERSONAL, UserRole.TRAINEE)
  @ApiOperation({ summary: 'Update a class as its trainer or reschedule/cancel it as its student' })
  @ApiResponse({ status: 200, description: 'In-person class updated' })
  @ApiResponse({ status: 403, description: 'Student tried to change a trainer-only field' })
  @ApiResponse({ status: 404, description: 'Not found' })
  patchInPersonClass(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PatchInPersonClassDto,
  ) {
    return this.calendarService.patchInPersonClass(user.id, id, dto);
  }

  @Delete('me/in-person-classes/:id')
  @Roles(UserRole.PERSONAL, UserRole.TRAINEE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel an in-person class as either participant (idempotent)' })
  @ApiResponse({ status: 200, description: 'In-person class cancelled' })
  @ApiResponse({ status: 404, description: 'Not found' })
  cancelInPersonClass(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.calendarService.cancelInPersonClass(user.id, id);
  }
}
