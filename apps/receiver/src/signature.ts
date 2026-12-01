import crypto from 'node:crypto';

export type SignatureStatus = 'valid' | 'invalid' | 'unavailable';

export function verifyRelayBoxSignature(
  secret: string | null | undefined,
  signatureHeader: string | undefined,
  rawBody: string,
  toleranceSeconds = 300,
): { status: SignatureStatus; reason: string } {
  if (!secret || secret.trim().length === 0) {
    return { status: 'unavailable', reason: 'No signing secret configured on receiver' };
  }
  if (!signatureHeader || signatureHeader.trim().length === 0) {
    return { status: 'invalid', reason: 'Missing X-RelayBox-Signature header' };
  }

  const parts = signatureHeader.split(',').map((p) => p.trim());
  let timestamp: number | null = null;
  let signatureHex: string | null = null;

  for (const part of parts) {
    if (part.startsWith('t=')) {
      const parsed = Number(part.slice(2));
      if (Number.isInteger(parsed) && parsed > 0) {
        timestamp = parsed;
      }
    } else if (part.startsWith('v1=')) {
      signatureHex = part.slice(3);
    }
  }

  if (timestamp === null || !signatureHex) {
    return { status: 'invalid', reason: 'Malformed signature header format' };
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return { status: 'invalid', reason: 'Signature timestamp outside tolerance window' };
  }

  const expectedHex = crypto
    .createHmac('sha256', secret.trim())
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = Buffer.from(signatureHex, 'hex');

  if (expectedBuf.length !== actualBuf.length) {
    return { status: 'invalid', reason: 'Signature digest length mismatch' };
  }

  const valid = crypto.timingSafeEqual(expectedBuf, actualBuf);
  return valid
    ? { status: 'valid', reason: 'HMAC-SHA256 signature verified' }
    : { status: 'invalid', reason: 'HMAC-SHA256 digest mismatch' };
}
