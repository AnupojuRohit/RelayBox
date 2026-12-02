import { CircuitState } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  computeDestinationHealth,
  countsTowardCircuitBreaker,
} from '../src/modules/deliveries/circuit-breaker.js';

describe('Circuit Breaker Failure Classification & Health', () => {
  it('counts only remote availability/transport failures toward circuit opening', () => {
    expect(countsTowardCircuitBreaker('CONNECTION_ERROR')).toBe(true);
    expect(countsTowardCircuitBreaker('DNS_ERROR')).toBe(true);
    expect(countsTowardCircuitBreaker('TIMEOUT')).toBe(true);
    expect(countsTowardCircuitBreaker('HTTP_5XX')).toBe(true);
    expect(countsTowardCircuitBreaker('HTTP_408')).toBe(true);

    expect(countsTowardCircuitBreaker('HTTP_429')).toBe(false);
    expect(countsTowardCircuitBreaker('HTTP_4XX')).toBe(false);
    expect(countsTowardCircuitBreaker('HTTP_3XX')).toBe(false);
    expect(countsTowardCircuitBreaker('SSRF_BLOCKED')).toBe(false);
    expect(countsTowardCircuitBreaker('DESTINATION_INACTIVE')).toBe(false);
  });

  it('computes accurate destination health states without assuming untested destinations are healthy', () => {
    expect(
      computeDestinationHealth(
        {
          circuitState: CircuitState.CLOSED,
          circuitConsecutiveFailures: 0,
          circuitLastSuccessAt: null,
        },
        0,
      ),
    ).toBe('UNKNOWN');

    expect(
      computeDestinationHealth(
        {
          circuitState: CircuitState.CLOSED,
          circuitConsecutiveFailures: 0,
          circuitLastSuccessAt: new Date(),
        },
        1,
      ),
    ).toBe('HEALTHY');

    expect(
      computeDestinationHealth(
        {
          circuitState: CircuitState.CLOSED,
          circuitConsecutiveFailures: 2,
          circuitLastSuccessAt: new Date(),
        },
        5,
      ),
    ).toBe('DEGRADED');

    expect(
      computeDestinationHealth(
        {
          circuitState: CircuitState.OPEN,
          circuitConsecutiveFailures: 5,
          circuitLastSuccessAt: null,
        },
        5,
      ),
    ).toBe('OPEN_CIRCUIT');

    expect(
      computeDestinationHealth(
        {
          circuitState: CircuitState.HALF_OPEN,
          circuitConsecutiveFailures: 5,
          circuitLastSuccessAt: null,
        },
        5,
      ),
    ).toBe('RECOVERING');
  });
});
