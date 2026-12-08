import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../config/env.schema';
import { ResendEmailProvider } from './resend-email.provider';

describe('ResendEmailProvider', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  function createProvider() {
    const configService = {
      get: (key: string) => {
        if (key === 'RESEND_API_KEY') return 're_test_key';
        if (key === 'EMAIL_FROM') return 'Movy <noreply@example.com>';
        return undefined;
      },
    } as unknown as ConfigService<EnvConfig, true>;
    return new ResendEmailProvider(configService);
  }

  it('sends via Resend API and returns provider message id', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'msg_123' }),
    }) as unknown as typeof fetch;

    const provider = createProvider();
    const result = await provider.send({
      to: 'aluno@example.com',
      subject: 'Convite',
      html: '<p>oi</p>',
      text: 'oi',
    });

    expect(result.providerMessageId).toBe('msg_123');
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api.resend.com/emails',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer re_test_key',
        }),
      }),
    );
  });

  it('throws when Resend responds with an error status', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => 'unauthorized',
    }) as unknown as typeof fetch;

    const provider = createProvider();
    await expect(
      provider.send({
        to: 'aluno@example.com',
        subject: 'Convite',
        html: '<p>oi</p>',
        text: 'oi',
      }),
    ).rejects.toThrow(/Resend API responded with status 401/);
  });
});
