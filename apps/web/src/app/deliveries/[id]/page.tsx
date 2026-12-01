'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, RotateCcw } from 'lucide-react';
import { CopyButton } from '@/components/CopyButton';
import { ErrorBanner } from '@/components/ErrorBanner';
import { JsonViewer } from '@/components/JsonViewer';
import { StatusBadge } from '@/components/StatusBadge';
import { apiClient } from '@/lib/api-client';
import { formatDuration, formatExactTime, formatRelativeTime } from '@/lib/format';
import type { DeliveryDetail } from '@/types/api';

export default function DeliveryDetailPage() {
  const params = useParams<{ id: string }>();
  const [delivery, setDelivery] = useState<DeliveryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [retryMsg, setRetryMsg] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiClient.getDelivery(params.id);
      setDelivery(data);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleManualRetry() {
    setRetrying(true);
    setRetryMsg(null);
    try {
      await apiClient.retryDelivery(params.id);
      setRetryMsg('Manual retry initiated — delivery transitioned to PENDING for immediate worker pickup.');
      await load();
    } catch (err) {
      setError(err);
    } finally {
      setRetrying(false);
    }
  }

  if (loading && !delivery) {
    return <div className="h-64 rounded-lg border border-zinc-800 bg-zinc-900/30 animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <Link
            href="/deliveries"
            className="p-1.5 rounded border border-zinc-800 text-zinc-400 hover:text-white"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold text-white">Delivery Detail</h2>
              {delivery && <StatusBadge status={delivery.status} />}
              {delivery?.isReplay && (
                <span className="px-2 py-0.5 rounded bg-purple-950/60 text-purple-300 border border-purple-800/70 text-xs">
                  REPLAY
                </span>
              )}
            </div>
            {delivery && (
              <div className="flex items-center gap-2 text-xs text-zinc-500 mt-0.5">
                <span className="font-mono">{delivery.id}</span>
                <CopyButton value={delivery.id} label="ID" />
              </div>
            )}
          </div>
        </div>

        {delivery && (
          <button
            type="button"
            disabled={delivery.status !== 'FAILED' || retrying}
            onClick={() => void handleManualRetry()}
            title={
              delivery.status !== 'FAILED'
                ? `Only FAILED deliveries can be manually retried (current: ${delivery.status})`
                : 'Schedule immediate retry'
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {retrying ? 'Retrying...' : 'Manual Retry'}
          </button>
        )}
      </div>

      <ErrorBanner error={error} onRetry={() => void load()} />

      {retryMsg && (
        <div className="rounded-lg border border-emerald-800/70 bg-emerald-950/30 p-3 text-xs text-emerald-200">
          {retryMsg}
        </div>
      )}

      {delivery && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
              <div className="text-zinc-400">Event</div>
              <Link
                href={`/events/${delivery.event.id}`}
                className="font-mono text-blue-400 hover:underline mt-1 block"
              >
                {delivery.event.type}
              </Link>
              <div className="text-zinc-500 font-mono truncate">{delivery.event.id}</div>
            </div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
              <div className="text-zinc-400">Destination</div>
              <Link
                href={`/destinations/${delivery.destination.id}`}
                className="text-zinc-100 hover:text-blue-400 font-medium mt-1 block"
              >
                {delivery.destination.name}
              </Link>
              <div className="text-zinc-500 font-mono truncate">{delivery.destination.url}</div>
            </div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
              <div className="text-zinc-400">Attempts</div>
              <div className="text-zinc-100 mt-1 text-base font-semibold">
                {delivery.attemptCount} / {delivery.maxAttempts}
              </div>
              <div className="text-zinc-500">
                {delivery.status === 'PENDING'
                  ? `Next attempt: ${formatRelativeTime(delivery.nextAttemptAt)}`
                  : delivery.completedAt
                    ? `Completed: ${formatRelativeTime(delivery.completedAt)}`
                    : 'Active'}
              </div>
            </div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
              <div className="text-zinc-400">Last Outcome</div>
              <div className="text-zinc-100 font-mono mt-1">
                {delivery.lastHttpStatus ? `HTTP ${delivery.lastHttpStatus}` : 'No HTTP status'}
              </div>
              <div className="text-red-400 font-mono truncate">
                {delivery.lastErrorCode ?? '—'}
              </div>
            </div>
          </div>

          {delivery.lastErrorMessage && (
            <div className="rounded-lg border border-red-900/60 bg-red-950/20 p-3 text-xs text-red-200">
              <strong>Last Error:</strong> {delivery.lastErrorMessage}
            </div>
          )}

          <JsonViewer data={delivery.event.payload} title="Event Payload" />

          {/* Attempt History */}
          <div className="space-y-3">
            <h3 className="text-sm font-medium text-white">
              Attempt History ({delivery.attempts.length})
            </h3>
            {delivery.attempts.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
                No delivery attempts have been executed yet. Ensure the RelayBox worker is running.
              </div>
            ) : (
              <div className="space-y-3">
                {delivery.attempts.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-4 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-white">
                          Attempt #{a.attemptNumber}
                        </span>
                        {a.httpStatus !== null && (
                          <span
                            className={`px-2 py-0.5 rounded font-mono ${
                              a.httpStatus >= 200 && a.httpStatus < 300
                                ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-800/70'
                                : 'bg-red-950/60 text-red-300 border border-red-800/70'
                            }`}
                          >
                            HTTP {a.httpStatus}
                          </span>
                        )}
                        {a.errorCode && (
                          <span className="font-mono text-red-400">{a.errorCode}</span>
                        )}
                        <span className="text-zinc-400">
                          Duration: {formatDuration(a.durationMs)}
                        </span>
                      </div>
                      <span className="text-zinc-500 font-mono">
                        {formatExactTime(a.startedAt)}
                      </span>
                    </div>
                    {a.errorMessage && (
                      <div className="text-red-300">{a.errorMessage}</div>
                    )}
                    {a.responseSnippet && (
                      <div>
                        <div className="text-[11px] text-zinc-500 mb-1">
                          Response Body Preview
                        </div>
                        <pre className="p-2 rounded bg-zinc-950 border border-zinc-800 font-mono text-[11px] text-zinc-300 overflow-x-auto">
                          {a.responseSnippet}
                        </pre>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
