import { NoopEmailProvider } from './noop-email.provider';

describe('NoopEmailProvider', () => {
  it('logs and resolves without calling an external API', async () => {
    const provider = new NoopEmailProvider();
    const result = await provider.send({
      to: 'aluno@example.com',
      subject: 'Convite Movy',
      html: '<p>Olá</p>',
      text: 'Olá',
    });

    expect(result).toEqual({ providerMessageId: null });
  });
});
