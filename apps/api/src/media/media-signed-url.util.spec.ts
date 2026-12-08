import { signMediaAccess, verifyMediaAccessSignature } from './media-signed-url.util';

describe('media-signed-url.util', () => {
  const secret = 'test-signing-secret-at-least-32-chars!!';
  const mediaId = '11111111-1111-4111-8111-111111111111';

  it('signs and verifies a future expiry', () => {
    const exp = Math.floor(Date.now() / 1000) + 300;
    const sig = signMediaAccess(mediaId, exp, secret);
    expect(verifyMediaAccessSignature(mediaId, exp, sig, secret)).toBe(true);
  });

  it('rejects expired signatures', () => {
    const exp = Math.floor(Date.now() / 1000) - 10;
    const sig = signMediaAccess(mediaId, exp, secret);
    expect(verifyMediaAccessSignature(mediaId, exp, sig, secret)).toBe(false);
  });

  it('rejects tampered signatures or media ids', () => {
    const exp = Math.floor(Date.now() / 1000) + 300;
    const sig = signMediaAccess(mediaId, exp, secret);
    expect(verifyMediaAccessSignature(mediaId, exp, `${sig}x`, secret)).toBe(false);
    expect(
      verifyMediaAccessSignature('22222222-2222-4222-8222-222222222222', exp, sig, secret),
    ).toBe(false);
  });
});
