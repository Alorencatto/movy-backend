import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { type AuthUser, CurrentUser } from '../common/auth/decorators';
import { DeleteAccountDto, SetAvatarFromMediaDto, UpdateMeDto } from './dto/users.dto';
import { UsersService } from './users.service';

@ApiTags('Users')
@ApiBearerAuth()
@Controller()
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get authenticated user profile and roles' })
  @ApiResponse({ status: 200, description: 'Authenticated user profile' })
  async getMe(@CurrentUser() user: AuthUser) {
    return this.usersService.getMe(user.id);
  }

  @Patch('me')
  @ApiOperation({ summary: 'Update authenticated user profile (name, timezone, cref)' })
  @ApiResponse({ status: 200, description: 'Updated user profile' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  async updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateMeDto) {
    return this.usersService.updateMe(user.id, dto);
  }

  @Put('me/avatar')
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({
    schema: {
      oneOf: [
        {
          type: 'object',
          required: ['file'],
          properties: {
            file: { type: 'string', format: 'binary', description: 'JPEG, PNG or WEBP image' },
          },
        },
        {
          type: 'object',
          required: ['mediaId'],
          properties: {
            mediaId: { type: 'string', format: 'uuid' },
          },
        },
      ],
    },
  })
  @ApiOperation({
    summary: 'Create or replace the authenticated user profile photo (student or trainer)',
  })
  @ApiResponse({ status: 200, description: 'Profile updated with avatar' })
  @ApiResponse({ status: 400, description: 'Missing/invalid file or mediaId' })
  async putAvatar(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: SetAvatarFromMediaDto,
  ) {
    return this.usersService.setMyAvatar(user.id, file, body.mediaId);
  }

  @Delete('me/avatar')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove the authenticated user profile photo' })
  @ApiResponse({ status: 200, description: 'Profile without avatar' })
  async deleteAvatar(@CurrentUser() user: AuthUser) {
    return this.usersService.clearMyAvatar(user.id);
  }

  @Delete('me')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Soft-delete authenticated account after email confirmation' })
  @ApiResponse({ status: 200, description: 'Account disabled and anonymized' })
  @ApiResponse({ status: 400, description: 'confirmEmail mismatch' })
  async deleteMe(@CurrentUser() user: AuthUser, @Body() dto: DeleteAccountDto) {
    return this.usersService.deleteMe(user.id, dto);
  }
}
