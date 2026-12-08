import { createHmac, timingSafeEqual } from 'node:crypto';

export function signMediaAccess(mediaId: string, expiresAtUnix: number, secret: string): string {
  return createHmac('sha256', secret)
    .update(`${mediaId}.${expiresAtUnix}`)
    .digest('base64url');
}

export function verifyMediaAccessSignature(
  mediaId: string,
  expiresAtUnix: number,
  signature: string,
  secret: string,
): boolean {
  if (!Number.isFinite(expiresAtUnix) || expiresAtUnix <= 0) {
    return false;
  }

  if (expiresAtUnix * 1000 <= Date.now()) {
    return false;
  }

  const expected = signMediaAccess(mediaId, expiresAtUnix, secret);
  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(signature);

  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, actualBuf);
}
