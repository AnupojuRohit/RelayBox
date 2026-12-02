'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Zap } from 'lucide-react';
import { CopyButton } from '@/components/CopyButton';
import { ErrorBanner } from '@/components/ErrorBanner';
import { ActiveBadge, StatusBadge } from '@/components/StatusBadge';
import { apiClient } from '@/lib/api-client';
import { formatExactTime, formatRelativeTime } from '@/lib/format';
import type { DestinationDetail, DestinationTestResult } from '@/types/api';

export default function DestinationDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [dest, setDest] = useState<DestinationDetail | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [rateLimitRequestsPerMinute, setRateLimitRequestsPerMinute] = useState('');
  const [circuitFailureThreshold, setCircuitFailureThreshold] = useState('5');
  const [circuitOpenDurationMs, setCircuitOpenDurationMs] = useState('60000');
  const [circuitHalfOpenMaxProbes, setCircuitHalfOpenMaxProbes] = useState('3');
  const [circuitSuccessThreshold, setCircuitSuccessThreshold] = useState('2');
  const [resettingCircuit, setResettingCircuit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<DestinationTestResult | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiClient.getDestination(params.id);
      setDest(data);
      setName(data.name);
      setUrl(data.url);
      setIsActive(data.isActive);
      setRateLimitRequestsPerMinute(
        data.rateLimitRequestsPerMinute === null
          ? ''
          : String(data.rateLimitRequestsPerMinute),
      );
      setCircuitFailureThreshold(String(data.circuit.failureThreshold));
      setCircuitOpenDurationMs(String(data.circuit.openDurationMs));
      setCircuitHalfOpenMaxProbes(String(data.circuit.halfOpenMaxProbes));
      setCircuitSuccessThreshold(String(data.circuit.successThreshold));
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

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiClient.updateDestination(params.id, {
        name,
        url,
        isActive,
        rateLimitRequestsPerMinute:
          rateLimitRequestsPerMinute.trim() === ''
            ? null
            : Number(rateLimitRequestsPerMinute),
        circuitFailureThreshold: Number(circuitFailureThreshold),
        circuitOpenDurationMs: Number(circuitOpenDurationMs),
        circuitHalfOpenMaxProbes: Number(circuitHalfOpenMaxProbes),
        circuitSuccessThreshold: Number(circuitSuccessThreshold),
      });
      await load();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiClient.testDestination(params.id);
      setTestResult(res);
    } catch (err) {
      setError(err);
    } finally {
      setTesting(false);
    }
  }

  async function handleDelete() {
    try {
      await apiClient.deleteDestination(params.id);
      router.push('/destinations');
    } catch (err) {
      setError(err);
    }
  }

  async function handleResetCircuit() {
    setResettingCircuit(true);
    try {
      await apiClient.resetDestinationCircuit(params.id);
      await load();
    } catch (err) {
      setError(err);
    } finally {
      setResettingCircuit(false);
    }
  }

  if (loading && !dest) {
    return <div className="h-64 rounded-lg border border-zinc-800 bg-zinc-900/30 animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <Link
            href="/destinations"
            className="p-1.5 rounded border border-zinc-800 text-zinc-400 hover:text-white"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold text-white">{dest?.name ?? 'Destination'}</h2>
              {dest && <ActiveBadge active={dest.isActive} />}
              {dest && (
                <span
                  className={`px-2 py-0.5 rounded text-xs font-medium border ${
                    dest.health === 'HEALTHY'
                      ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800/70'
                      : dest.health === 'OPEN_CIRCUIT'
                        ? 'bg-red-950/60 text-red-300 border-red-800/70'
                        : dest.health === 'RECOVERING' || dest.health === 'DEGRADED'
                          ? 'bg-amber-950/60 text-amber-300 border-amber-800/70'
                          : 'bg-zinc-900 text-zinc-400 border-zinc-700'
                  }`}
                >
                  {dest.health}
                </span>
              )}
            </div>
            {dest && (
              <div className="flex items-center gap-2 text-xs text-zinc-500 mt-0.5">
                <span className="font-mono">{dest.id}</span>
                <CopyButton value={dest.id} label="ID" />
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={testing}
            onClick={() => void handleTest()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-zinc-200"
          >
            <Zap className="w-3.5 h-3.5" />
            {testing ? 'Sending Test...' : 'Test Endpoint'}
          </button>
          <button
            type="button"
            onClick={() => void handleDelete()}
            className="px-3 py-1.5 rounded-md border border-red-900/80 bg-red-950/40 hover:bg-red-900/50 text-xs font-medium text-red-200"
          >
            Delete
          </button>
        </div>
      </div>

      <ErrorBanner error={error} onRetry={() => void load()} />

      {testResult && (
        <div
          className={`rounded-lg border p-4 text-xs space-y-1 ${
            testResult.ok
              ? 'border-emerald-800/70 bg-emerald-950/30 text-emerald-200'
              : 'border-red-800/70 bg-red-950/30 text-red-200'
          }`}
        >
          <div className="font-medium">
            Synthetic Test {testResult.ok ? 'Succeeded' : 'Failed'} — HTTP{' '}
            {testResult.httpStatus ?? 'N/A'} ({testResult.durationMs}ms)
          </div>
          {testResult.errorMessage && <div>Error: {testResult.errorMessage}</div>}
          {testResult.responseSnippet && (
            <pre className="mt-2 p-2 rounded bg-zinc-950 border border-zinc-800 font-mono text-[11px] overflow-x-auto">
              {testResult.responseSnippet}
            </pre>
          )}
        </div>
      )}

      {dest && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <StatBox label="Total Deliveries" value={dest.stats.total} />
            <StatBox label="Succeeded" value={dest.stats.succeeded} />
            <StatBox label="Failed" value={dest.stats.failed} />
            <StatBox label="Pending" value={dest.stats.pending} />
            <StatBox label="Processing" value={dest.stats.processing} />
          </div>

          {/* Circuit Breaker Status */}
          <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-4 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <h3 className="text-sm font-medium text-white">
                  Circuit Breaker — <span className="font-mono">{dest.circuit.state}</span>
                </h3>
                <p className="text-xs text-zinc-400">
                  Protects worker capacity by pausing outgoing requests when consecutive remote failures reach the threshold.
                </p>
              </div>
              <button
                type="button"
                disabled={
                  resettingCircuit ||
                  (dest.circuit.state === 'CLOSED' && dest.circuit.consecutiveFailures === 0)
                }
                onClick={() => void handleResetCircuit()}
                className="px-3 py-1.5 rounded-md border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-100 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {resettingCircuit ? 'Resetting...' : 'Reset Circuit to CLOSED'}
              </button>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="rounded border border-zinc-800 bg-zinc-950 p-2.5">
                <div className="text-zinc-400">Consecutive Failures</div>
                <div className="text-white font-mono mt-0.5">
                  {dest.circuit.consecutiveFailures} / {dest.circuit.failureThreshold}
                </div>
              </div>
              <div className="rounded border border-zinc-800 bg-zinc-950 p-2.5">
                <div className="text-zinc-400">Recovery Probes</div>
                <div className="text-white font-mono mt-0.5">
                  {dest.circuit.consecutiveSuccesses} / {dest.circuit.successThreshold}
                </div>
              </div>
              <div className="rounded border border-zinc-800 bg-zinc-950 p-2.5">
                <div className="text-zinc-400">Open Until</div>
                <div className="text-white mt-0.5">
                  {dest.circuit.openUntil ? formatRelativeTime(dest.circuit.openUntil) : '—'}
                </div>
              </div>
              <div className="rounded border border-zinc-800 bg-zinc-950 p-2.5">
                <div className="text-zinc-400">Last Failure / Success</div>
                <div className="text-zinc-300 mt-0.5 truncate">
                  {dest.circuit.lastFailureAt
                    ? `Fail ${formatRelativeTime(dest.circuit.lastFailureAt)}`
                    : 'No failures'}{' '}
                  •{' '}
                  {dest.circuit.lastSuccessAt
                    ? `OK ${formatRelativeTime(dest.circuit.lastSuccessAt)}`
                    : 'No successes'}
                </div>
              </div>
            </div>
          </div>

          <form
            onSubmit={handleSave}
            className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-4 space-y-4"
          >
            <h3 className="text-sm font-medium text-white">Configuration</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Endpoint URL</label>
                <input
                  required
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Requests per minute (blank disables custom limit)
                </label>
                <input
                  type="number"
                  min={1}
                  max={6000}
                  value={rateLimitRequestsPerMinute}
                  onChange={(e) => setRateLimitRequestsPerMinute(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Circuit Failure Threshold
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={circuitFailureThreshold}
                  onChange={(e) => setCircuitFailureThreshold(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Circuit Open Duration (ms)
                </label>
                <input
                  type="number"
                  min={1000}
                  max={3600000}
                  value={circuitOpenDurationMs}
                  onChange={(e) => setCircuitOpenDurationMs(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Half-Open Max Probes & Success Threshold
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={circuitHalfOpenMaxProbes}
                    onChange={(e) => setCircuitHalfOpenMaxProbes(e.target.value)}
                    title="Max concurrent probes in HALF_OPEN"
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
                  />
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={circuitSuccessThreshold}
                    onChange={(e) => setCircuitSuccessThreshold(e.target.value)}
                    title="Consecutive probe successes to CLOSE circuit"
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
                  />
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between flex-wrap gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                Active (disabled destinations do not receive newly ingested events; existing pending deliveries remain inspectable)
              </label>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
            <div className="text-[11px] text-zinc-500">
              Created: {formatExactTime(dest.createdAt)} • Updated: {formatExactTime(dest.updatedAt)}
            </div>
          </form>

          <div className="rounded-lg border border-zinc-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-800 bg-zinc-900/60 flex items-center justify-between">
              <h3 className="text-sm font-medium text-white">Recent Deliveries</h3>
              <Link
                href={`/deliveries?destinationId=${dest.id}`}
                className="text-xs text-blue-400 hover:text-blue-300"
              >
                View all
              </Link>
            </div>
            {dest.recentDeliveries.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500">
                No deliveries recorded for this destination yet.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-900/40 text-zinc-400 border-b border-zinc-800">
                  <tr>
                    <th className="px-4 py-2.5">Delivery</th>
                    <th className="px-4 py-2.5">Event Type</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Attempts</th>
                    <th className="px-4 py-2.5">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {dest.recentDeliveries.map((d) => (
                    <tr key={d.id} className="hover:bg-zinc-900/40">
                      <td className="px-4 py-2.5 font-mono">
                        <Link href={`/deliveries/${d.id}`} className="text-blue-400 hover:underline">
                          {d.id}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-zinc-200">{d.event.type}</td>
                      <td className="px-4 py-2.5">
                        <StatusBadge status={d.status} />
                      </td>
                      <td className="px-4 py-2.5 text-zinc-400">
                        {d.attemptCount}/{d.maxAttempts}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-400">
                        {formatRelativeTime(d.createdAt)}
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

function StatBox({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
      <div className="text-[11px] text-zinc-400">{label}</div>
      <div className="text-xl font-semibold text-white mt-0.5">{value}</div>
    </div>
  );
}
