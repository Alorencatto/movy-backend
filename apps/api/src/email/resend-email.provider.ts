import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../config/env.schema';
import type { EmailProvider, SendEmailInput, SendEmailResult } from './email.types';

@Injectable()
export class ResendEmailProvider implements EmailProvider {
  private readonly logger = new Logger(ResendEmailProvider.name);
  private readonly apiKey: string;
  private readonly from: string;

  constructor(configService: ConfigService<EnvConfig, true>) {
    this.apiKey = configService.get('RESEND_API_KEY', { infer: true }) ?? '';
    this.from = configService.get('EMAIL_FROM', { infer: true }) ?? '';
  }

  async send(input: SendEmailInput): Promise<SendEmailResult> {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.from,
          to: [input.to],
          subject: input.subject,
          html: input.html,
          text: input.text,
        }),
      });

      if (!response.ok) {
        const errorBody = await response.text();
        this.logger.error({
          event: 'email.failed',
          provider: 'resend',
          to: input.to,
          subject: input.subject,
          status: response.status,
          error: errorBody.slice(0, 500),
        });
        throw new Error(`Resend API responded with status ${response.status}`);
      }

      const payload = (await response.json()) as { id?: string };
      this.logger.log({
        event: 'email.sent',
        provider: 'resend',
        to: input.to,
        subject: input.subject,
        providerMessageId: payload.id ?? null,
      });

      return { providerMessageId: payload.id ?? null };
    } catch (error) {
      if (!(error instanceof Error && error.message.startsWith('Resend API responded'))) {
        this.logger.error({
          event: 'email.failed',
          provider: 'resend',
          to: input.to,
          subject: input.subject,
          error: error instanceof Error ? error.message : 'unknown_error',
        });
      }
      throw error;
    }
  }
}
