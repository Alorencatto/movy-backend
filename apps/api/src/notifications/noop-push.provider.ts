import { Injectable, Logger } from '@nestjs/common';
import type { PushMessage, PushProvider } from './push.types';

@Injectable()
export class NoopPushProvider implements PushProvider {
  private readonly logger = new Logger(NoopPushProvider.name);

  async send(_message: PushMessage): Promise<{ providerMessageId: string | null }> {
    this.logger.log({
      event: 'push.sent',
      provider: 'noop',
    });
    return { providerMessageId: null };
  }
}
