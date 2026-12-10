import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../config/env.schema';
import { FcmPushProvider } from './fcm-push.provider';
import { NativePushProvider } from './native-push.provider';
import { NoopPushProvider } from './noop-push.provider';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PUSH_PROVIDER } from './push.types';

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NoopPushProvider,
    FcmPushProvider,
    NativePushProvider,
    {
      provide: PUSH_PROVIDER,
      inject: [ConfigService, NoopPushProvider, FcmPushProvider, NativePushProvider],
      useFactory: (
        configService: ConfigService<EnvConfig, true>,
        noop: NoopPushProvider,
        fcm: FcmPushProvider,
        native: NativePushProvider,
      ) => {
        const provider = configService.get('PUSH_PROVIDER', { infer: true });
        if (provider === 'multi') return native;
        return provider === 'fcm' ? fcm : noop;
      },
    },
  ],
  exports: [NotificationsService, PUSH_PROVIDER],
})
export class NotificationsModule {}
