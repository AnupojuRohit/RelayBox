import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { signWebhookPayload } from '../../lib/crypto.js';
import { UnsafeDestinationError } from '../../lib/errors.js';
import {
  resolveAndValidateDestinationUrl,
  type UrlSecurityOptions,
} from '../../lib/url-security.js';
import { classifyHttpStatus, type DeliveryErrorCode } from './retry-policy.js';

export interface SendWebhookParams {
  deliveryId: string;
  attemptNumber: number;
  eventId: string;
  eventType: string;
  eventPayload: unknown;
  destinationUrl: string;
  destinationSecret: string;
  timeoutMs: number;
  urlSecurity?: UrlSecurityOptions;
}

export interface SendWebhookResult {
  ok: boolean;
  httpStatus: number | null;
  responseSnippet: string | null;
  errorCode: DeliveryErrorCode | null;
  errorMessage: string | null;
  durationMs: number;
  startedAt: Date;
  completedAt: Date;
}

const MAX_RESPONSE_SNIPPET_BYTES = 1024;

export async function sendWebhookHttpRequest(
  params: SendWebhookParams,
): Promise<SendWebhookResult> {
  const startedAt = new Date();
  const startMs = Date.now();

  let resolved;
  try {
    resolved = await resolveAndValidateDestinationUrl(
      params.destinationUrl,
      params.urlSecurity,
    );
  } catch (error) {
    const completedAt = new Date();
    const message = error instanceof Error ? error.message : 'Destination URL validation failed';
    const errorCode: DeliveryErrorCode =
      error instanceof UnsafeDestinationError && !message.startsWith('DNS resolution')
        ? 'SSRF_BLOCKED'
        : error instanceof UnsafeDestinationError && message.startsWith('DNS resolution')
          ? 'DNS_ERROR'
          : 'SSRF_BLOCKED';

    return {
      ok: false,
      httpStatus: null,
      responseSnippet: null,
      errorCode,
      errorMessage: message,
      durationMs: Date.now() - startMs,
      startedAt,
      completedAt,
    };
  }

  const timestampSeconds = Math.floor(startedAt.getTime() / 1000);
  const bodyObject = {
    id: params.deliveryId,
    eventId: params.eventId,
    type: params.eventType,
    timestamp: startedAt.toISOString(),
    data: params.eventPayload,
  };
  const rawBody = JSON.stringify(bodyObject);
  const signature = signWebhookPayload(
    params.destinationSecret,
    timestampSeconds,
    rawBody,
  );

  // Pin the TCP connection to the exact IP address validated by resolveAndValidateDestinationUrl
  // to prevent DNS rebinding TOCTOU races while preserving Host and TLS SNI.
  const pinnedLookup: LookupFunction = (_hostname, _options, callback) => {
    callback(null, resolved.resolvedAddress, resolved.family);
  };

  const transport = resolved.url.protocol === 'https:' ? https : http;

  return new Promise<SendWebhookResult>((resolve) => {
    let settled = false;
    const finish = (result: Omit<SendWebhookResult, 'durationMs' | 'startedAt' | 'completedAt'>) => {
      if (settled) return;
      settled = true;
      const completedAt = new Date();
      resolve({
        ...result,
        durationMs: Date.now() - startMs,
        startedAt,
        completedAt,
      });
    };

    const req = transport.request(
      resolved.url,
      {
        method: 'POST',
        lookup: pinnedLookup,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(rawBody, 'utf8'),
          'User-Agent': 'RelayBox-Webhook/0.1',
          'X-RelayBox-Event-Id': params.eventId,
          'X-RelayBox-Event-Type': params.eventType,
          'X-RelayBox-Delivery-Id': params.deliveryId,
          'X-RelayBox-Attempt': String(params.attemptNumber),
          'X-RelayBox-Signature': signature,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let collectedBytes = 0;

        res.on('data', (chunk: Buffer) => {
          if (collectedBytes < MAX_RESPONSE_SNIPPET_BYTES) {
            const remaining = MAX_RESPONSE_SNIPPET_BYTES - collectedBytes;
            chunks.push(chunk.subarray(0, remaining));
            collectedBytes += Math.min(chunk.length, remaining);
          }
        });

        res.on('end', () => {
          const status = res.statusCode ?? 0;
          const snippet = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : null;
          const errorCode = classifyHttpStatus(status);

          if (errorCode === null) {
            finish({
              ok: true,
              httpStatus: status,
              responseSnippet: snippet,
              errorCode: null,
              errorMessage: null,
            });
          } else {
            finish({
              ok: false,
              httpStatus: status,
              responseSnippet: snippet,
              errorCode,
              errorMessage: `Endpoint responded with HTTP ${status}`,
            });
          }
        });

        res.on('error', (err) => {
          finish({
            ok: false,
            httpStatus: res.statusCode ?? null,
            responseSnippet: null,
            errorCode: 'CONNECTION_ERROR',
            errorMessage: err.message,
          });
        });
      },
    );

    req.setTimeout(params.timeoutMs, () => {
      req.destroy(new Error(`Request timed out after ${params.timeoutMs}ms`));
    });

    req.on('error', (err) => {
      const msg = err.message || 'HTTP request failed';
      const isTimeout = msg.includes('timed out');
      finish({
        ok: false,
        httpStatus: null,
        responseSnippet: null,
        errorCode: isTimeout ? 'TIMEOUT' : 'CONNECTION_ERROR',
        errorMessage: msg,
      });
    });

    req.write(rawBody, 'utf8');
    req.end();
  });
}
