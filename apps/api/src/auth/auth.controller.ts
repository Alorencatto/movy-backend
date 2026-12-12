import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { type AuthUser, CurrentUser, Public } from '../common/auth/decorators';
import { extractClientIp } from '../common/throttler/app-throttler.guard';
import { AuthService } from './auth.service';
import {
  AuthSessionResponseDto,
  ChangePasswordDto,
  ChangePasswordResponseDto,
  ForgotPasswordDto,
  ForgotPasswordResponseDto,
  LoginDto,
  LogoutDto,
  LogoutResponseDto,
  RefreshDto,
  RefreshSessionResponseDto,
  RegisterDto,
  ResetPasswordDto,
  ResetPasswordResponseDto,
} from './dto/auth.dto';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('register')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create account and select initial roles' })
  @ApiResponse({
    status: 201,
    description: 'Account created and tokens issued',
    type: AuthSessionResponseDto,
  })
  @ApiResponse({ status: 409, description: 'Email already in use' })
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Authenticate with email/password and issue session' })
  @ApiResponse({
    status: 200,
    description: 'Authenticated successfully',
    type: AuthSessionResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Rotate refresh session and issue fresh access token' })
  @ApiResponse({ status: 200, description: 'Session rotated', type: RefreshSessionResponseDto })
  @ApiResponse({ status: 401, description: 'Invalid, expired, or reused refresh token' })
  refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke current or all refresh sessions for authenticated user' })
  @ApiResponse({ status: 200, description: 'Logged out successfully', type: LogoutResponseDto })
  logout(@CurrentUser() user: AuthUser, @Body() dto: LogoutDto) {
    return this.authService.logout(user.id, dto);
  }

  @Public()
  @Post('password/forgot')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @ApiOperation({
    summary: 'Request a single-use password reset link (always returns 202 to prevent enumeration)',
  })
  @ApiResponse({
    status: 202,
    description: 'Reset request accepted',
    type: ForgotPasswordResponseDto,
  })
  @ApiResponse({ status: 429, description: 'Too many requests (5/hour per email or IP)' })
  forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    return this.authService.forgotPassword(dto, extractClientIp(req));
  }

  @Public()
  @Post('password/reset')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @ApiOperation({
    summary: 'Reset password with a single-use token and revoke all active refresh sessions',
  })
  @ApiResponse({
    status: 200,
    description: 'Password updated',
    type: ResetPasswordResponseDto,
  })
  @ApiResponse({ status: 400, description: 'RESET_TOKEN_INVALID or validation error' })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Post('password/change')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Change password while authenticated; revokes all refresh sessions',
  })
  @ApiResponse({ status: 200, description: 'Password changed', type: ChangePasswordResponseDto })
  @ApiResponse({ status: 400, description: 'CURRENT_PASSWORD_INVALID or validation error' })
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.authService.changePassword(user.id, dto);
  }
}
