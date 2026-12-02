import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/env.js';

describe('Environment configuration', () => {
  it('rejects invalid numeric and URL configuration', () => {
    expect(() =>
      parseEnv({
        DATABASE_URL: 'postgresql://relaybox:relaybox@localhost:5432/relaybox',
        PORT: '70000',
      }),
    ).toThrow(/PORT|65535/);

    expect(() =>
      parseEnv({
        DATABASE_URL: 'mysql://relaybox/relaybox',
      }),
    ).toThrow(/DATABASE_URL/);
  });

  it('applies safe local development defaults', () => {
    const env = parseEnv({
      DATABASE_URL: 'postgresql://relaybox:relaybox@localhost:5432/relaybox',
    });
    expect(env.PORT).toBe(3000);
    expect(env.WORKER_CONCURRENCY).toBe(5);
    expect(env.ALLOW_PRIVATE_DESTINATIONS).toBe(false);
  });
});
