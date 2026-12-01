'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { ErrorBanner } from '@/components/ErrorBanner';
import { StatusBadge } from '@/components/StatusBadge';
import { apiClient } from '@/lib/api-client';
import { formatExactTime, formatRelativeTime } from '@/lib/format';
import type { DeliveryListItem, DeliveryStatus, Destination } from '@/types/api';

function DeliveriesPageContent() {
  const searchParams = useSearchParams();
  const [items, setItems] = useState<DeliveryListItem[]>([]);
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const limit = 25;

  const [status, setStatus] = useState<DeliveryStatus | ''>(
    (searchParams.get('status') as DeliveryStatus) || '',
  );
  const [destinationId, setDestinationId] = useState(
    searchParams.get('destinationId') || '',
  );
  const [eventType, setEventType] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, dests] = await Promise.all([
        apiClient.listDeliveries({
          status: status || undefined,
          destinationId: destinationId || undefined,
          eventType: eventType || undefined,
          errorCode: errorCode || undefined,
          limit,
          offset,
        }),
        apiClient.listDestinations({ limit: 100 }),
      ]);
      setItems(res.items);
      setTotal(res.total);
      setDestinations(dests.items);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [status, destinationId, eventType, errorCode, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleRetry(id: string) {
    setRetryingId(id);
    try {
      await apiClient.retryDelivery(id);
      await load();
    } catch (err) {
      setError(err);
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-white">Delivery Explorer</h2>
        <p className="text-xs text-zinc-400">
          Inspect delivery lifecycles, retry schedules, and manually retry failed deliveries ({total} total).
        </p>
      </div>

      <ErrorBanner error={error} onRetry={() => void load()} />

      <div className="flex flex-wrap gap-3">
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as DeliveryStatus | '');
            setOffset(0);
          }}
          className="rounded-md border border-zinc-800 bg-zinc-900/50 px-3 py-2 text-xs text-zinc-200"
        >
          <option value="">All statuses</option>
          <option value="PENDING">PENDING</option>
          <option value="PROCESSING">PROCESSING</option>
          <option value="SUCCEEDED">SUCCEEDED</option>
          <option value="FAILED">FAILED</option>
        </select>

        <select
          value={destinationId}
          onChange={(e) => {
            setDestinationId(e.target.value);
            setOffset(0);
          }}
          className="rounded-md border border-zinc-800 bg-zinc-900/50 px-3 py-2 text-xs text-zinc-200"
        >
          <option value="">All destinations</option>
          {destinations.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>

        <input
          value={eventType}
          onChange={(e) => {
            setEventType(e.target.value);
            setOffset(0);
          }}
          placeholder="Filter by event type..."
          className="rounded-md border border-zinc-800 bg-zinc-900/50 px-3 py-2 text-xs text-white"
        />

        <select
          value={errorCode}
          onChange={(e) => {
            setErrorCode(e.target.value);
            setOffset(0);
          }}
          className="rounded-md border border-zinc-800 bg-zinc-900/50 px-3 py-2 text-xs text-zinc-200"
        >
          <option value="">All failure codes</option>
          <option value="HTTP_5XX">HTTP_5XX</option>
          <option value="HTTP_4XX">HTTP_4XX</option>
          <option value="TIMEOUT">TIMEOUT</option>
          <option value="CONNECTION_ERROR">CONNECTION_ERROR</option>
          <option value="DNS_ERROR">DNS_ERROR</option>
          <option value="SSRF_BLOCKED">SSRF_BLOCKED</option>
        </select>
      </div>

      {loading ? (
        <div className="h-48 rounded-lg border border-zinc-800 bg-zinc-900/30 animate-pulse" />
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-800 p-10 text-center space-y-2">
          <p className="text-sm font-medium text-zinc-200">No deliveries match these filters</p>
          <p className="text-xs text-zinc-400">
            Deliveries are created when events are ingested while active destinations exist.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-zinc-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-900/80 text-zinc-400 border-b border-zinc-800">
              <tr>
                <th className="px-4 py-3 font-medium">Delivery</th>
                <th className="px-4 py-3 font-medium">Event</th>
                <th className="px-4 py-3 font-medium">Destination</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Attempts</th>
                <th className="px-4 py-3 font-medium">Last Error / HTTP</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {items.map((d) => (
                <tr key={d.id} className="hover:bg-zinc-900/40">
                  <td className="px-4 py-3 font-mono">
                    <Link href={`/deliveries/${d.id}`} className="text-blue-400 hover:underline">
                      {d.id.slice(0, 12)}…
                    </Link>
                    {d.isReplay && (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-purple-950/60 text-purple-300 border border-purple-800/70 text-[10px]">
                        REPLAY
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono">
                    <Link href={`/events/${d.eventId}`} className="text-zinc-200 hover:text-blue-400">
                      {d.event.type}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-zinc-300">{d.destination.name}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={d.status} />
                  </td>
                  <td className="px-4 py-3 text-zinc-400">
                    {d.attemptCount}/{d.maxAttempts}
                  </td>
                  <td className="px-4 py-3 font-mono text-zinc-400">
                    {d.lastHttpStatus ? `HTTP ${d.lastHttpStatus}` : ''}{' '}
                    {d.lastErrorCode ? `(${d.lastErrorCode})` : d.lastHttpStatus ? '' : '—'}
                  </td>
                  <td className="px-4 py-3 text-zinc-400" title={formatExactTime(d.createdAt)}>
                    {formatRelativeTime(d.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {d.status === 'FAILED' ? (
                      <button
                        type="button"
                        disabled={retryingId === d.id}
                        onClick={() => void handleRetry(d.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-50"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {retryingId === d.id ? 'Retrying...' : 'Retry'}
                      </button>
                    ) : (
                      <Link
                        href={`/deliveries/${d.id}`}
                        className="text-zinc-400 hover:text-zinc-200"
                      >
                        Inspect
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {total > limit && (
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span>
            Showing {offset + 1}–{Math.min(offset + limit, total)} of {total}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - limit))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-zinc-800 disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={offset + limit >= total}
              onClick={() => setOffset(offset + limit)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-zinc-800 disabled:opacity-40"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function DeliveriesPage() {
  return (
    <Suspense fallback={<div className="h-48 rounded-lg border border-zinc-800 bg-zinc-900/30 animate-pulse" />}>
      <DeliveriesPageContent />
    </Suspense>
  );
}
