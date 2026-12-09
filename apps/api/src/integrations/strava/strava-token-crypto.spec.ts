import { randomBytes } from 'node:crypto';
import { StravaTokenCrypto } from './strava-token-crypto';

describe('StravaTokenCrypto', () => {
  const key = randomBytes(32).toString('base64');
  const crypto = new StravaTokenCrypto(key, 1);

  it('round-trips plaintext with AAD userId', () => {
    const enc = crypto.encrypt('access-token-value', 'user-1');
    expect(enc.startsWith('v1:')).toBe(true);
    expect(crypto.decrypt(enc, 'user-1')).toBe('access-token-value');
  });

  it('fails decrypt with different AAD', () => {
    const enc = crypto.encrypt('secret', 'user-1');
    expect(() => crypto.decrypt(enc, 'user-2')).toThrow();
  });
});
