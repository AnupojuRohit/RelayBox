'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Repeat } from 'lucide-react';
import { CopyButton } from '@/components/CopyButton';
import { ErrorBanner } from '@/components/ErrorBanner';
import { JsonViewer } from '@/components/JsonViewer';
import { StatusBadge } from '@/components/StatusBadge';
import { apiClient } from '@/lib/api-client';
import { formatExactTime, formatRelativeTime } from '@/lib/format';
import type { Destination, EventDetail, ReplayEventResponse } from '@/types/api';

export default function EventDetailPage() {
  const params = useParams<{ id: string }>();
  const [event, setEvent] = useState<EventDetail | null>(null);
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [selectedDestIds, setSelectedDestIds] = useState<string[]>([]);
  const [showReplay, setShowReplay] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [replayResult, setReplayResult] = useState<ReplayEventResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ev, destList] = await Promise.all([
        apiClient.getEvent(params.id),
        apiClient.listDestinations({ isActive: true, limit: 100 }),
      ]);
      setEvent(ev);
      setDestinations(destList.items);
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

  function toggleDestination(id: string) {
    setSelectedDestIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function handleReplay() {
    setReplaying(true);
    try {
      const res = await apiClient.replayEvent(
        params.id,
        selectedDestIds.length > 0 ? selectedDestIds : undefined,
      );
      setReplayResult(res);
      setShowReplay(false);
      setSelectedDestIds([]);
      await load();
    } catch (err) {
      setError(err);
    } finally {
      setReplaying(false);
    }
  }

  if (loading && !event) {
    return <div className="h-64 rounded-lg border border-zinc-800 bg-zinc-900/30 animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <Link
            href="/events"
            className="p-1.5 rounded border border-zinc-800 text-zinc-400 hover:text-white"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h2 className="text-lg font-semibold text-white font-mono">
              {event?.type ?? 'Event'}
            </h2>
            {event && (
              <div className="flex items-center gap-2 text-xs text-zinc-500 mt-0.5">
                <span className="font-mono">{event.id}</span>
                <CopyButton value={event.id} label="ID" />
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowReplay((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
        >
          <Repeat className="w-3.5 h-3.5" />
          Replay Event
        </button>
      </div>

      <ErrorBanner error={error} onRetry={() => void load()} />

      {replayResult && (
        <div className="rounded-lg border border-emerald-800/70 bg-emerald-950/30 p-4 text-xs text-emerald-200 space-y-1">
          <strong>
            Replay Queued: {replayResult.deliveriesCreated} new delivery record(s) created
          </strong>
          <p className="text-emerald-300/80">
            Original delivery records remain untouched. New replay deliveries will be processed by the worker.
          </p>
        </div>
      )}

      {showReplay && (
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4 space-y-3">
          <h3 className="text-sm font-medium text-white">Confirm Event Replay</h3>
          <p className="text-xs text-zinc-400">
            Replaying creates new <span className="font-mono">PENDING</span> delivery records for this event without overwriting existing delivery history. Leave all unchecked to replay to all active destinations ({destinations.length}).
          </p>
          {destinations.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {destinations.map((d) => (
                <label
                  key={d.id}
                  className="flex items-center gap-2 p-2 rounded border border-zinc-800 bg-zinc-950 text-xs cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedDestIds.includes(d.id)}
                    onChange={() => toggleDestination(d.id)}
                  />
                  <span className="text-zinc-200 font-medium">{d.name}</span>
                  <span className="text-zinc-500 font-mono truncate">{d.url}</span>
                </label>
              ))}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowReplay(false)}
              className="px-3 py-1.5 rounded border border-zinc-800 text-xs text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={replaying || destinations.length === 0}
              onClick={() => void handleReplay()}
              className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
            >
              {replaying ? 'Creating Replay Deliveries...' : 'Execute Replay'}
            </button>
          </div>
        </div>
      )}

      {event && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
              <div className="text-zinc-400">Created</div>
              <div className="text-zinc-100 mt-1">{formatExactTime(event.createdAt)}</div>
            </div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
              <div className="text-zinc-400">Idempotency Key</div>
              <div className="text-zinc-100 font-mono mt-1">
                {event.idempotencyKey ?? 'None'}
              </div>
            </div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
              <div className="text-zinc-400">Total Deliveries</div>
              <div className="text-zinc-100 mt-1">{event.deliveries.length}</div>
            </div>
          </div>

          <JsonViewer data={event.payload} title="Event Payload" />

          <div className="rounded-lg border border-zinc-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-800 bg-zinc-900/60">
              <h3 className="text-sm font-medium text-white">Associated Deliveries</h3>
            </div>
            {event.deliveries.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500">
                No deliveries were generated for this event.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-900/40 text-zinc-400 border-b border-zinc-800">
                  <tr>
                    <th className="px-4 py-2.5">Delivery ID</th>
                    <th className="px-4 py-2.5">Destination</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Attempts</th>
                    <th className="px-4 py-2.5">Next Retry / Completed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {event.deliveries.map((d) => (
                    <tr key={d.id} className="hover:bg-zinc-900/40">
                      <td className="px-4 py-2.5 font-mono">
                        <Link href={`/deliveries/${d.id}`} className="text-blue-400 hover:underline">
                          {d.id}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5">
                        <Link
                          href={`/destinations/${d.destination.id}`}
                          className="text-zinc-200 hover:text-blue-400"
                        >
                          {d.destination.name}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge status={d.status} />
                      </td>
                      <td className="px-4 py-2.5 text-zinc-400">
                        {d.attemptCount}/{d.maxAttempts}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-400">
                        {d.completedAt
                          ? `Completed ${formatRelativeTime(d.completedAt)}`
                          : d.status === 'PENDING'
                            ? `Due ${formatRelativeTime(d.nextAttemptAt)}`
                            : 'In progress'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
