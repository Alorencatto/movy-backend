import { extractClientIp, resolveRateLimitTracker } from './app-throttler.guard';

describe('rate-limit tracker (#19)', () => {
  it('uses authenticated user id when req.user is populated, isolating users behind same IP', () => {
    const sharedProxyHeaders = { 'x-forwarded-for': '76.76.21.21' };
    const trackerA = resolveRateLimitTracker({
      user: { id: 'user-a', roles: ['PERSONAL'] },
      ip: '76.76.21.21',
      headers: sharedProxyHeaders,
    });
    const trackerB = resolveRateLimitTracker({
      user: { id: 'user-b', roles: ['PERSONAL'] },
      ip: '76.76.21.21',
      headers: sharedProxyHeaders,
    });

    expect(trackerA).toBe('user:user-a');
    expect(trackerB).toBe('user:user-b');
    expect(trackerA).not.toBe(trackerB);
  });

  it('falls back to client IP on public/unauthenticated routes', () => {
    expect(
      resolveRateLimitTracker({
        headers: { 'x-forwarded-for': '203.0.113.10, 76.76.21.21' },
        ip: '10.0.0.1',
      }),
    ).toBe('ip:203.0.113.10');

    expect(
      extractClientIp({
        headers: { 'x-real-ip': '198.51.100.7' },
      }),
    ).toBe('198.51.100.7');

    expect(extractClientIp({ ip: '127.0.0.1' })).toBe('127.0.0.1');
  });
});
