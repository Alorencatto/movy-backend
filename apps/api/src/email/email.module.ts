import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../config/env.schema';
import { NoopEmailProvider } from './noop-email.provider';
import { ResendEmailProvider } from './resend-email.provider';
import { EMAIL_PROVIDER } from './email.types';

@Global()
@Module({
  providers: [
    NoopEmailProvider,
    ResendEmailProvider,
    {
      provide: EMAIL_PROVIDER,
      inject: [ConfigService, NoopEmailProvider, ResendEmailProvider],
      useFactory: (
        configService: ConfigService<EnvConfig, true>,
        noop: NoopEmailProvider,
        resend: ResendEmailProvider,
      ) => {
        const provider = configService.get('EMAIL_PROVIDER', { infer: true });
        return provider === 'resend' ? resend : noop;
      },
    },
  ],
  exports: [EMAIL_PROVIDER],
})
export class EmailModule {}
