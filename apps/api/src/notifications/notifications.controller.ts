import { Body, Controller, Delete, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { type AuthUser, CurrentUser } from '../common/auth/decorators';
import { UpsertDeviceTokenDto } from './dto/notifications.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller()
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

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
