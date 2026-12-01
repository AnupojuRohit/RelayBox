import { DeliveryStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  generateWebhookSecret,
  signWebhookPayload,
  verifyWebhookSignature,
} from '../src/lib/crypto.js';
import {
  isPrivateOrReservedIp,
  resolveAndValidateDestinationUrl,
  validateDestinationUrlSyntax,
} from '../src/lib/url-security.js';
import {
  assertValidStatusTransition,
  computeBackoffDelayMs,
} from '../src/modules/deliveries/retry-policy.js';

describe('Webhook signing & verification', () => {
  it('generates whsec_ secrets and verifies valid signatures', () => {
    const secret = generateWebhookSecret();
    expect(secret).toMatch(/^whsec_[a-f0-9]{64}$/);

    const body = JSON.stringify({ id: 'del_1', type: 'order.created' });
    const now = 1_700_000_000;
    const header = signWebhookPayload(secret, now, body);

    expect(verifyWebhookSignature(secret, header, body, 300, now + 10)).toBe(true);
    expect(verifyWebhookSignature(secret, header, body + ' ', 300, now + 10)).toBe(false);
    expect(verifyWebhookSignature('whsec_wrong', header, body, 300, now + 10)).toBe(false);
    expect(verifyWebhookSignature(secret, header, body, 300, now + 400)).toBe(false);
    expect(verifyWebhookSignature(secret, 'malformed', body, 300, now)).toBe(false);
  });
});

describe('SSRF protection & URL validation', () => {
  it('identifies private, loopback, link-local, and public IPs accurately', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.5.4')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('100.64.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('fe80::1')).toBe(true);
    expect(isPrivateOrReservedIp('fc00::1')).toBe(true);

    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);
    expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false);
  });

  it('blocks localhost, credentials, unsupported schemes, and private IPs', async () => {
    expect(() => validateDestinationUrlSyntax('ftp://example.com/hook')).toThrow();
    expect(() => validateDestinationUrlSyntax('https://user:pass@example.com/hook')).toThrow();
    expect(() => validateDestinationUrlSyntax('http://localhost:3000/hook')).toThrow();
    expect(() => validateDestinationUrlSyntax('http://127.0.0.1/hook')).toThrow();
    await expect(resolveAndValidateDestinationUrl('http://10.0.0.5/hook')).rejects.toThrow();
  });
});

describe('Retry policy & status transitions', () => {
  it('enforces valid delivery status transitions', () => {
    expect(() =>
      assertValidStatusTransition(DeliveryStatus.PENDING, DeliveryStatus.PROCESSING),
    ).not.toThrow();
    expect(() =>
      assertValidStatusTransition(DeliveryStatus.PROCESSING, DeliveryStatus.SUCCEEDED),
    ).not.toThrow();
    expect(() =>
      assertValidStatusTransition(DeliveryStatus.PROCESSING, DeliveryStatus.PENDING),
    ).not.toThrow();
    expect(() =>
      assertValidStatusTransition(DeliveryStatus.PROCESSING, DeliveryStatus.FAILED),
    ).not.toThrow();

    expect(() =>
      assertValidStatusTransition(DeliveryStatus.SUCCEEDED, DeliveryStatus.PENDING),
    ).toThrow();
    expect(() =>
      assertValidStatusTransition(DeliveryStatus.FAILED, DeliveryStatus.PROCESSING),
    ).toThrow();
  });

  it('computes exponential backoff capped at maxDelayMs', () => {
    expect(computeBackoffDelayMs(1, 1000, 10000)).toBe(1000);
    expect(computeBackoffDelayMs(2, 1000, 10000)).toBe(2000);
    expect(computeBackoffDelayMs(3, 1000, 10000)).toBe(4000);
    expect(computeBackoffDelayMs(5, 1000, 10000)).toBe(10000);
  });
});
