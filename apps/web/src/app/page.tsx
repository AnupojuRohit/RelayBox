'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { RefreshCw, RotateCcw } from 'lucide-react';
import { ErrorBanner } from '@/components/ErrorBanner';
import { StatusBadge } from '@/components/StatusBadge';
import { apiClient } from '@/lib/api-client';
import { formatDuration, formatExactTime, formatRelativeTime } from '@/lib/format';
import type { DashboardMetrics, DeliveryListItem, MetricsWindow } from '@/types/api';

export default function DashboardPage() {
  const [windowVal, setWindowVal] = useState<MetricsWindow>('24h');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [recentDeliveries, setRecentDeliveries] = useState<DeliveryListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [m, d] = await Promise.all([
        apiClient.getMetrics(windowVal),
        apiClient.listDeliveries({ limit: 8, offset: 0 }),
      ]);
      setMetrics(m);
      setRecentDeliveries(d.items);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [windowVal]);

  useEffect(() => {
    setLoading(true);
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => void loadData(), 5000);
    return () => clearInterval(id);
  }, [autoRefresh, loadData]);

  async function handleRetry(id: string) {
    setRetryingId(id);
    try {
      await apiClient.retryDelivery(id);
      await loadData();
    } catch (err) {
      setError(err);
    } finally {
      setRetryingId(null);
    }
  }

  const maxBucketTotal =
    metrics?.timeSeries.reduce(
      (max, b) => Math.max(max, b.succeeded + b.failed + b.pending),
      0,
    ) ?? 0;

  return (
    <div className="space-y-6">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Operational Overview</h2>
          <p className="text-xs text-zinc-400">
            Real-time metrics aggregated from PostgreSQL delivery & attempt records.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-900 p-0.5">
            {(['1h', '24h', '7d'] as MetricsWindow[]).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setWindowVal(w)}
                className={`px-2.5 py-1 text-xs font-medium rounded ${
                  windowVal === w
                    ? 'bg-zinc-800 text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {w}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-zinc-800 bg-zinc-900 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded border-zinc-700 bg-zinc-950"
            />
            Auto-refresh (5s)
          </label>

          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-zinc-200"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      <ErrorBanner error={error} onRetry={() => void loadData()} />

      {/* Metric Cards */}
      {loading && !metrics ? (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-24 rounded-lg border border-zinc-800 bg-zinc-900/40 animate-pulse"
            />
          ))}
        </div>
      ) : metrics ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <MetricCard
              label="Total Events"
              value={metrics.summary.totalEvents}
              hint={`Window: ${metrics.window}`}
            />
            <MetricCard
              label="Total Deliveries"
              value={metrics.summary.totalDeliveries}
              hint={`${metrics.summary.totalAttempts} total attempts`}
            />
            <MetricCard
              label="Delivery Success Rate"
              value={
                metrics.summary.successRate !== null
                  ? `${metrics.summary.successRate}%`
                  : '—'
              }
              hint={
                metrics.summary.successRate !== null
                  ? `${metrics.summary.succeededDeliveries} / ${metrics.summary.succeededDeliveries + metrics.summary.failedDeliveries} terminal`
                  : 'No terminal deliveries yet'
              }
            />
            <MetricCard
              label="Avg HTTP Latency"
              value={formatDuration(metrics.summary.avgLatencyMs)}
              hint="Across completed HTTP attempts"
            />
            <MetricCard
              label="Succeeded"
              value={metrics.summary.succeededDeliveries}
              accent="text-emerald-400"
            />
            <MetricCard
              label="Failed"
              value={metrics.summary.failedDeliveries}
              accent={metrics.summary.failedDeliveries > 0 ? 'text-red-400' : undefined}
              hint={`${metrics.summary.retryableDeliveries} manually retryable`}
            />
            <MetricCard
              label="Pending / Processing"
              value={`${metrics.summary.pendingDeliveries} / ${metrics.summary.processingDeliveries}`}
            />
            <MetricCard
              label="Active Destinations"
              value={metrics.summary.activeDestinations}
            />
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-lg border border-zinc-800 bg-zinc-900/30 p-4">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-medium text-white">Delivery Volume Over Time</h3>
                  <p className="text-xs text-zinc-400">
                    Bucketed by {metrics.window === '7d' ? 'day' : metrics.window === '24h' ? 'hour' : 'minute'}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-zinc-400">
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-sm bg-emerald-500" /> Succeeded
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-sm bg-red-500" /> Failed
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-sm bg-amber-500" /> Pending
                  </span>
                </div>
              </div>

              {metrics.timeSeries.length === 0 ? (
                <div className="h-44 flex items-center justify-center text-xs text-zinc-500 border border-dashed border-zinc-800 rounded">
                  No delivery records in the selected time window.
                </div>
              ) : (
                <div className="h-44 flex items-end gap-1.5 pt-4 overflow-x-auto">
                  {metrics.timeSeries.map((b) => {
                    const total = b.succeeded + b.failed + b.pending;
                    const heightPct = maxBucketTotal > 0 ? (total / maxBucketTotal) * 100 : 0;
                    const sPct = total > 0 ? (b.succeeded / total) * 100 : 0;
                    const fPct = total > 0 ? (b.failed / total) * 100 : 0;
                    const pPct = total > 0 ? (b.pending / total) * 100 : 0;
                    return (
                      <div
                        key={b.bucket}
                        className="flex-1 min-w-[20px] flex flex-col items-center gap-1 h-full justify-end"
                        title={`${formatExactTime(b.bucket)}\nSucceeded: ${b.succeeded}, Failed: ${b.failed}, Pending: ${b.pending}`}
                      >
                        <div
                          className="w-full max-w-[32px] rounded-t overflow-hidden flex flex-col justify-end bg-zinc-800"
                          style={{ height: `${Math.max(heightPct, 6)}%` }}
                        >
                          {pPct > 0 && (
                            <div className="bg-amber-500" style={{ height: `${pPct}%` }} />
                          )}
                          {fPct > 0 && (
                            <div className="bg-red-500" style={{ height: `${fPct}%` }} />
                          )}
                          {sPct > 0 && (
                            <div className="bg-emerald-500" style={{ height: `${sPct}%` }} />
                          )}
                        </div>
                        <span className="text-[10px] text-zinc-500 font-mono truncate max-w-full">
                          {new Date(b.bucket).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-4">
              <h3 className="text-sm font-medium text-white mb-1">Failure Classifications</h3>
              <p className="text-xs text-zinc-400 mb-4">Attempt errors in selected window</p>
              {metrics.failureBreakdown.length === 0 ? (
                <div className="h-40 flex items-center justify-center text-xs text-zinc-500 border border-dashed border-zinc-800 rounded">
                  No failed attempts recorded in this window.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {metrics.failureBreakdown.map((item) => {
                    const maxErr = metrics.failureBreakdown[0]?.count ?? 1;
                    const pct = Math.round((item.count / maxErr) * 100);
                    return (
                      <div key={item.errorCode} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-mono text-zinc-300">{item.errorCode}</span>
                          <span className="text-zinc-400">{item.count}</span>
                        </div>
                        <div className="h-1.5 rounded bg-zinc-800 overflow-hidden">
                          <div className="h-full bg-red-500" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Recent Activity & Recent Failures */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
                <h3 className="text-sm font-medium text-white">Recent Deliveries</h3>
                <Link href="/deliveries" className="text-xs text-blue-400 hover:text-blue-300">
                  View all
                </Link>
              </div>
              {recentDeliveries.length === 0 ? (
                <div className="p-6 text-center text-xs text-zinc-400">
                  No deliveries yet.{' '}
                  <Link href="/events?send=1" className="text-blue-400 underline">
                    Send a test event
                  </Link>
                  .
                </div>
              ) : (
                <div className="divide-y divide-zinc-800/70">
                  {recentDeliveries.map((d) => (
                    <div
                      key={d.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-zinc-900/60"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/deliveries/${d.id}`}
                            className="font-mono text-zinc-200 hover:text-blue-400 truncate"
                          >
                            {d.event.type}
                          </Link>
                          <StatusBadge status={d.status} />
                        </div>
                        <div className="text-zinc-500 truncate mt-0.5">
                          {d.destination.name} • Attempt {d.attemptCount}/{d.maxAttempts}
                        </div>
                      </div>
                      <span className="text-zinc-500 shrink-0" title={formatExactTime(d.createdAt)}>
                        {formatRelativeTime(d.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
                <h3 className="text-sm font-medium text-white">Recent Failures</h3>
                <Link
                  href="/deliveries?status=FAILED"
                  className="text-xs text-blue-400 hover:text-blue-300"
                >
                  View failed
                </Link>
              </div>
              {metrics.recentFailures.length === 0 ? (
                <div className="p-6 text-center text-xs text-emerald-400/90">
                  All clear — no failed deliveries recorded.
                </div>
              ) : (
                <div className="divide-y divide-zinc-800/70">
                  {metrics.recentFailures.map((f) => (
                    <div
                      key={f.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-zinc-900/60"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/deliveries/${f.id}`}
                            className="font-mono text-zinc-200 hover:text-blue-400 truncate"
                          >
                            {f.event.type}
                          </Link>
                          <span className="font-mono text-[11px] text-red-400">
                            {f.lastErrorCode ?? 'FAILED'}
                          </span>
                        </div>
                        <div className="text-zinc-500 truncate mt-0.5">
                          {f.destination.name} • {f.lastErrorMessage ?? 'Delivery failed'}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={retryingId === f.id}
                        onClick={() => void handleRetry(f.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 shrink-0 disabled:opacity-50"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {retryingId === f.id ? 'Retrying...' : 'Retry'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function MetricCard({
  label,
  value,
  hint,
  accent,
}: {
  label: string;
  value: string | number;
  hint?: string;
  accent?: string;
}) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-4">
      <div className="text-xs text-zinc-400">{label}</div>
      <div className={`text-2xl font-semibold mt-1 tracking-tight ${accent ?? 'text-white'}`}>
        {value}
      </div>
      {hint && <div className="text-[11px] text-zinc-500 mt-1">{hint}</div>}
    </div>
  );
}
