import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Post,
  Query,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';
import { Public } from '../../common/auth/decorators';
import { StravaOauthService } from './strava-oauth.service';
import { StravaSyncService } from './strava-sync.service';
import { StravaWebhookService } from './strava-webhook.service';

@ApiTags('Strava')
@Controller()
export class StravaPublicController {
  constructor(
    private readonly oauth: StravaOauthService,
    private readonly webhook: StravaWebhookService,
    private readonly sync: StravaSyncService,
  ) {}

  @Public()
  @Get('integrations/strava/callback')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Finish Strava OAuth and redirect to the app or web dashboard',
    security: [],
  })
  @ApiQuery({ name: 'code', required: false, type: String })
  @ApiQuery({ name: 'state', required: true, type: String })
  @ApiQuery({ name: 'scope', required: false, type: String })
  @ApiQuery({ name: 'error', required: false, type: String })
  @ApiResponse({
    status: 302,
    description: 'Redirect with status=ok or status=erro and a motivo query parameter',
    headers: { Location: { schema: { type: 'string', format: 'uri' } } },
  })
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('scope') scope: string | undefined,
    @Query('error') error: string | undefined,
    @Res() res: Response,
  ) {
    const result = await this.oauth.handleCallback({ code, state, scope, error });
    return res.redirect(302, this.oauth.getCallbackRedirect(result));
  }

  @Public()
  @ApiExcludeEndpoint()
  @Get('integrations/strava/webhook')
  verifyWebhook(
    @Query('hub.mode') mode: string | undefined,
    @Query('hub.challenge') challenge: string | undefined,
    @Query('hub.verify_token') verifyToken: string | undefined,
  ) {
    return this.webhook.verifySubscription({
      'hub.mode': mode,
      'hub.challenge': challenge,
      'hub.verify_token': verifyToken,
    });
  }

  @Public()
  @ApiExcludeEndpoint()
  @Post('integrations/strava/webhook')
  @HttpCode(200)
  async receiveWebhook(@Body() body: Record<string, unknown>) {
    await this.webhook.ingestEvent(body);
    return { ok: true };
  }

  @Public()
  @ApiExcludeEndpoint()
  @Post('internal/strava/worker')
  @HttpCode(200)
  async worker(
    @Headers('x-worker-secret') workerSecret: string | undefined,
    @Headers('x-vercel-cron') vercelCron: string | undefined,
    @Headers('authorization') authorization: string | undefined,
  ) {
    this.assertWorkerAuth(workerSecret, vercelCron, authorization);
    return this.sync.processBatch(10);
  }

  private assertWorkerAuth(
    workerSecret: string | undefined,
    vercelCron: string | undefined,
    authorization: string | undefined,
  ): void {
    const expected = this.oauth.getWorkerSecret();
    if (expected && workerSecret && this.secretsMatch(workerSecret, expected)) {
      return;
    }

    const cronSecret = this.oauth.getCronSecret();
    if (
      process.env.NODE_ENV === 'production' &&
      vercelCron === '1' &&
      cronSecret &&
      authorization === `Bearer ${cronSecret}`
    ) {
      return;
    }

    throw new UnauthorizedException('Invalid worker credentials.');
  }

  private secretsMatch(a: string, b: string): boolean {
    const ba = Buffer.from(a);
    const bb = Buffer.from(b);
    if (ba.length !== bb.length) return false;
    return timingSafeEqual(ba, bb);
  }
}
