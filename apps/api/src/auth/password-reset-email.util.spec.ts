import {
  buildPasswordResetEmailContent,
  buildPasswordResetUrl,
} from './password-reset-email.util';

describe('password-reset-email.util (#14)', () => {
  it('builds reset URL preserving existing query params if present', () => {
    expect(buildPasswordResetUrl('https://painel.movy.app/redefinir-senha', 'tok_123')).toBe(
      'https://painel.movy.app/redefinir-senha?token=tok_123',
    );
    expect(
      buildPasswordResetUrl('https://painel.movy.app/redefinir-senha?lang=pt', 'tok_123'),
    ).toBe('https://painel.movy.app/redefinir-senha?lang=pt&token=tok_123');
  });

  it('escapes HTML in user name and embeds reset URL', () => {
    const email = buildPasswordResetEmailContent({
      userName: 'Ana <script>',
      resetUrl: 'https://painel.movy.app/redefinir-senha?token=abc',
      expiresInMinutes: 60,
    });
    expect(email.subject).toContain('Movy');
    expect(email.html).toContain('Ana &lt;script&gt;');
    expect(email.text).toContain('https://painel.movy.app/redefinir-senha?token=abc');
  });
});
