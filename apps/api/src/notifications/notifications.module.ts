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
      inject: [ConfigService, NoopPushProvider, NativePushProvider],
      useFactory: (
        configService: ConfigService<EnvConfig, true>,
        noop: NoopPushProvider,
        native: NativePushProvider,
      ) => {
        const provider = configService.get('PUSH_PROVIDER', { infer: true });
        return provider === 'noop' ? noop : native;
      },
    },
  ],
  exports: [NotificationsService, PUSH_PROVIDER],
})
export class NotificationsModule {}
