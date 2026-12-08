import { Injectable, Logger } from '@nestjs/common';
import type { EmailProvider, SendEmailInput, SendEmailResult } from './email.types';

@Injectable()
export class NoopEmailProvider implements EmailProvider {
  private readonly logger = new Logger(NoopEmailProvider.name);

  async send(input: SendEmailInput): Promise<SendEmailResult> {
    this.logger.log({
      event: 'email.sent',
      provider: 'noop',
      to: input.to,
      subject: input.subject,
    });
    return { providerMessageId: null };
  }
}
