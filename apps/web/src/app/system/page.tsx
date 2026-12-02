'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { ErrorBanner } from '@/components/ErrorBanner';
import { apiClient, RECEIVER_URL } from '@/lib/api-client';
import { formatExactTime, formatRelativeTime } from '@/lib/format';
import type { SystemHealth } from '@/types/api';

export default function SystemHealthPage() {
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.getSystemHealth();
      setHealth(res);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 10_000);
    return () => clearInterval(id);
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-white">System Health & Workers</h2>
          <p className="text-xs text-zinc-400">
            Live connectivity for the Fastify API, PostgreSQL 16, and persisted worker heartbeats.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-xs text-zinc-200"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      <ErrorBanner error={error} onRetry={() => void load()} />

      {loading && !health ? (
        <div className="h-40 rounded-lg border border-zinc-800 bg-zinc-900/30 animate-pulse" />
      ) : health ? (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <HealthCard title="API Server" status={health.api} detail="Fastify HTTP server reachable" />
            <HealthCard
              title="PostgreSQL Database"
              status={health.database === 'connected' ? 'healthy' : 'unavailable'}
              detail={health.database === 'connected' ? 'SELECT 1 succeeded' : 'Database unreachable'}
            />
            <HealthCard
              title="Delivery Worker"
              status={health.worker.status}
              detail={`${health.worker.activeWorkers} active worker(s) within 30s heartbeat window`}
            />
          </div>

          <div className="rounded-lg border border-zinc-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-800 bg-zinc-900/60">
              <h3 className="text-sm font-medium text-white">Worker Heartbeats</h3>
            </div>
            {health.worker.workers.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-400">
                No worker heartbeats recorded yet. Start the worker with{' '}
                <code className="font-mono text-zinc-200">npm run worker:dev</code>.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-900/40 text-zinc-400 border-b border-zinc-800">
                  <tr>
                    <th className="px-4 py-2.5">Worker ID</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Processed</th>
                    <th className="px-4 py-2.5">Concurrency</th>
                    <th className="px-4 py-2.5">Active</th>
                    <th className="px-4 py-2.5">Failed</th>
                    <th className="px-4 py-2.5">Poll Interval</th>
                    <th className="px-4 py-2.5">Last Heartbeat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {health.worker.workers.map((w) => (
                    <tr key={w.id}>
                      <td className="px-4 py-2.5 font-mono text-zinc-200">{w.id}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                            w.isLive
                              ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800/70'
                              : 'bg-zinc-900 text-zinc-400 border-zinc-700'
                          }`}
                        >
                          {w.isLive ? 'LIVE' : w.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-zinc-300">{w.processedCount}</td>
                      <td className="px-4 py-2.5 text-zinc-300">{w.concurrency}</td>
                      <td className="px-4 py-2.5 text-zinc-300">{w.activeCount}</td>
                      <td className="px-4 py-2.5 text-zinc-300">{w.failedCount}</td>
                      <td className="px-4 py-2.5 text-zinc-400">{w.pollIntervalMs}ms</td>
                      <td className="px-4 py-2.5 text-zinc-400" title={formatExactTime(w.lastHeartbeatAt)}>
                        {formatRelativeTime(w.lastHeartbeatAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-4 text-xs text-zinc-400 space-y-1">
            <div className="font-medium text-zinc-200">Local Development Environment</div>
            <p>
              This RelayBox instance is configured for local development only. The local test webhook receiver is expected at{' '}
              <a href={RECEIVER_URL} target="_blank" rel="noreferrer" className="text-blue-400 underline font-mono">
                {RECEIVER_URL}
              </a>
              .
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}

function HealthCard({
  title,
  status,
  detail,
}: {
  title: string;
  status: string;
  detail: string;
}) {
  const isOk = status === 'healthy';
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs text-zinc-400">{title}</span>
        <span
          className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
            isOk
              ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800/70'
              : 'bg-amber-950/60 text-amber-300 border-amber-800/70'
          }`}
        >
          {status.toUpperCase()}
        </span>
      </div>
      <div className="text-xs text-zinc-300 mt-2">{detail}</div>
    </div>
  );
}
