import { Injectable, Logger } from '@nestjs/common';
import type { PushMessage, PushProvider } from './push.types';

@Injectable()
export class NoopPushProvider implements PushProvider {
  private readonly logger = new Logger(NoopPushProvider.name);

  async send(message: PushMessage): Promise<{ providerMessageId: string | null }> {
    this.logger.log({
      event: 'push.sent',
      provider: 'noop',
      tokenSuffix: message.token.slice(-8),
      title: message.title,
    });
    return { providerMessageId: null };
  }
}
