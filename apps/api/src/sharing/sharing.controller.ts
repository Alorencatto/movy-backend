import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { type AuthUser, CurrentUser, Public } from '../common/auth/decorators';
import { CreateShareLinkDto, PublicRoutineResponseDto } from './dto/sharing.dto';
import { SharingService } from './sharing.service';

@ApiTags('Sharing')
@Controller()
export class SharingController {
  constructor(private readonly sharingService: SharingService) {}

  @Post('routines/:id/share-links')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a public read-only share link for a routine' })
  @ApiResponse({ status: 201, description: 'Share link created; secret token returned once' })
  createShareLink(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) routineId: string,
    @Body() dto: CreateShareLinkDto,
  ) {
    return this.sharingService.createShareLink(user.id, routineId, dto);
  }

  @Delete('routines/:id/share-links/:linkId')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke a routine share link' })
  revokeShareLink(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) routineId: string,
    @Param('linkId', new ParseUUIDPipe()) linkId: string,
  ) {
    return this.sharingService.revokeShareLink(user.id, routineId, linkId);
  }

  @Public()
  @Get('public/routines/:token')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Read minimal public projection of a shared routine' })
  @ApiResponse({
    status: 200,
    description: 'Minimal routine projection without personal data',
    type: PublicRoutineResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Invalid, expired, or revoked share link' })
  async getPublicRoutine(
    @Param('token') token: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    return this.sharingService.getPublicRoutineByToken(token);
  }
}
