import { Module } from '@nestjs/common';
import { RunsModule } from '../../runs/runs.module';
import { StravaActivitiesService } from './strava-activities.service';
import { StravaApiClient } from './strava-api.client';
import { StravaOauthService } from './strava-oauth.service';
import { StravaPublicController } from './strava-public.controller';
import { StravaSyncService } from './strava-sync.service';
import { StravaWebhookService } from './strava-webhook.service';
import { StravaController } from './strava.controller';

@Module({
  imports: [RunsModule],
  controllers: [StravaController, StravaPublicController],
  providers: [
    StravaApiClient,
    StravaOauthService,
    StravaWebhookService,
    StravaSyncService,
    StravaActivitiesService,
  ],
  exports: [StravaOauthService, StravaSyncService],
})
export class StravaModule {}
