import { Body, Controller, Delete, Get, Header, Headers, Patch, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { type AuthUser, CurrentUser, Public } from '../common/auth/decorators';
import { NotificationPreferencesDto, UpsertDeviceTokenDto } from './dto/notifications.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller()
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get('me/notification-preferences')
  @ApiResponse({ status: 200, type: NotificationPreferencesDto })
  getPreferences(@CurrentUser() user: AuthUser) {
    return this.notificationsService.getPreferences(user.id);
  }

  @Patch('me/notification-preferences')
  @ApiResponse({ status: 200, type: NotificationPreferencesDto })
  updatePreferences(@CurrentUser() user: AuthUser, @Body() dto: NotificationPreferencesDto) {
    return this.notificationsService.updatePreferences(user.id, dto);
  }

  @Public()
  @Get('internal/notifications/tick')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Dispatch queued notifications; requires configured CRON_SECRET' })
  async tick(@Headers('authorization') authorization?: string) {
    if (!this.notificationsService.authorizeWorker(authorization)) throw new UnauthorizedException();
    return { processed: await this.notificationsService.runWorker() };
  }

  @Post('me/device-tokens')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Register or refresh a device push token' })
  @ApiResponse({ status: 201, description: 'Device token upserted' })
  upsertDeviceToken(@CurrentUser() user: AuthUser, @Body() dto: UpsertDeviceTokenDto) {
    return this.notificationsService.upsertDeviceToken(user.id, dto);
  }

  @Delete('me/device-tokens/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a device push token' })
  @ApiResponse({ status: 200, description: 'Device token revoked' })
  revokeDeviceToken(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.notificationsService.revokeDeviceToken(user.id, id);
  }
}
