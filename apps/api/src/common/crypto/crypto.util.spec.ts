import { hashCanonicalPayload, normalizeEmail, sha256Hex } from './crypto.util';

describe('crypto.util', () => {
  it('normalizes emails by trimming and lowercasing', () => {
    expect(normalizeEmail('  Ana.Silva@OpenGym.COM  ')).toBe('ana.silva@opengym.com');
  });

  it('produces deterministic canonical hashes regardless of object key order', () => {
    const a = { b: 2, a: 1, nested: { z: 'x', a: true } };
    const b = { nested: { a: true, z: 'x' }, a: 1, b: 2 };
    expect(hashCanonicalPayload(a)).toBe(hashCanonicalPayload(b));
  });

  it('produces different hashes when values change', () => {
    const h1 = hashCanonicalPayload({ reps: 10, loadKg: 40 });
    const h2 = hashCanonicalPayload({ reps: 12, loadKg: 40 });
    expect(h1).not.toBe(h2);
    expect(sha256Hex('test')).toHaveLength(64);
  });
});
