import { buildInvitationEmailContent } from './invitation-email.util';

describe('invitation-email.util', () => {
  it('includes trainer name, token and expiry without leaking raw HTML', () => {
    const content = buildInvitationEmailContent({
      trainerName: 'Ana <PT>',
      token: 'tok_abc',
      expiresAt: new Date('2026-12-15T12:00:00.000Z'),
    });

    expect(content.subject).toContain('Ana <PT>');
    expect(content.text).toContain('tok_abc');
    expect(content.html).toContain('Ana &lt;PT&gt;');
    expect(content.html).toContain('tok_abc');
    expect(content.html).toContain('2026-12-15T12:00:00.000Z');
  });
});
