'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, Search, Trash2, Zap } from 'lucide-react';
import { CopyButton } from '@/components/CopyButton';
import { ErrorBanner } from '@/components/ErrorBanner';
import { ActiveBadge } from '@/components/StatusBadge';
import { apiClient, RECEIVER_URL } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format';
import type { CreatedDestination, Destination, DestinationTestResult } from '@/types/api';

export default function DestinationsPage() {
  const [items, setItems] = useState<Destination[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [activeFilter, setActiveFilter] = useState<'all' | 'true' | 'false'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [rateLimitRequestsPerMinute, setRateLimitRequestsPerMinute] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [createdSecret, setCreatedSecret] = useState<CreatedDestination | null>(null);
  const [testResult, setTestResult] = useState<DestinationTestResult | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Destination | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.listDestinations({
        search: search || undefined,
        isActive: activeFilter === 'all' ? undefined : activeFilter === 'true',
        limit: 50,
        offset: 0,
      });
      setItems(res.items);
      setTotal(res.total);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [search, activeFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const created = await apiClient.createDestination({
        name,
        url,
        isActive,
        rateLimitRequestsPerMinute:
          rateLimitRequestsPerMinute.trim() === ''
            ? null
            : Number(rateLimitRequestsPerMinute),
      });
      setCreatedSecret(created);
      setName('');
      setUrl('');
      setIsActive(true);
      setRateLimitRequestsPerMinute('');
      setShowCreate(false);
      await load();
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleActive(dest: Destination) {
    try {
      await apiClient.updateDestination(dest.id, { isActive: !dest.isActive });
      await load();
    } catch (err) {
      setError(err);
    }
  }

  async function handleTest(dest: Destination) {
    setTestingId(dest.id);
    setTestResult(null);
    try {
      const res = await apiClient.testDestination(dest.id);
      setTestResult(res);
    } catch (err) {
      setError(err);
    } finally {
      setTestingId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await apiClient.deleteDestination(deleteTarget.id);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Webhook Destinations</h2>
          <p className="text-xs text-zinc-400">
            Endpoints registered to receive events from RelayBox ({total} total).
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Destination
        </button>
      </div>

      <ErrorBanner error={error} onRetry={() => void load()} />

      {createdSecret && (
        <div className="rounded-lg border border-emerald-800/80 bg-emerald-950/30 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-emerald-200">
              Destination &ldquo;{createdSecret.name}&rdquo; created
            </p>
            <button
              type="button"
              onClick={() => setCreatedSecret(null)}
              className="text-xs text-zinc-400 hover:text-white"
            >
              Dismiss
            </button>
          </div>
          <p className="text-xs text-emerald-300/90">
            Copy this signing secret now — it is not returned again by ordinary API reads. Paste it into the Local Receiver UI to verify webhook signatures.
          </p>
          <div className="flex items-center gap-2 bg-zinc-950 border border-zinc-800 rounded px-3 py-2">
            <code className="text-xs font-mono text-emerald-300 flex-1 break-all">
              {createdSecret.secret}
            </code>
            <CopyButton value={createdSecret.secret} label="Secret" />
          </div>
        </div>
      )}

      {testResult && (
        <div
          className={`rounded-lg border p-4 text-xs space-y-1 ${
            testResult.ok
              ? 'border-emerald-800/70 bg-emerald-950/30 text-emerald-200'
              : 'border-red-800/70 bg-red-950/30 text-red-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <strong>
              Synthetic Test Delivery {testResult.ok ? 'Succeeded' : 'Failed'} (HTTP{' '}
              {testResult.httpStatus ?? 'N/A'} in {testResult.durationMs}ms)
            </strong>
            <button
              type="button"
              onClick={() => setTestResult(null)}
              className="text-zinc-400 hover:text-white"
            >
              Dismiss
            </button>
          </div>
          <div className="text-zinc-300">
            Not persisted to event/delivery history.{' '}
            {testResult.errorMessage ? `Error: ${testResult.errorMessage}` : ''}
          </div>
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-white">Register New Destination</h3>
            <button
              type="button"
              onClick={() => {
                setName('Local Receiver');
                setUrl(`${RECEIVER_URL.replace('localhost', '127.0.0.1')}/webhook`);
              }}
              className="text-xs text-blue-400 hover:text-blue-300"
            >
              Use Local Receiver URL
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Orders Webhook Consumer"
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
                placeholder="https://example.com/webhooks"
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Requests per minute (optional)
              </label>
              <input
                type="number"
                min={1}
                max={6000}
                value={rateLimitRequestsPerMinute}
                onChange={(e) => setRateLimitRequestsPerMinute(e.target.value)}
                placeholder="No custom limit"
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
              />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              Active immediately (receives new events)
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-3 py-1.5 rounded-md border border-zinc-800 text-xs text-zinc-300 hover:bg-zinc-900"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
              >
                {submitting ? 'Creating...' : 'Create Destination'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or URL..."
            className="w-full rounded-md border border-zinc-800 bg-zinc-900/50 pl-9 pr-3 py-2 text-xs text-white"
          />
        </div>
        <select
          value={activeFilter}
          onChange={(e) => setActiveFilter(e.target.value as 'all' | 'true' | 'false')}
          className="rounded-md border border-zinc-800 bg-zinc-900/50 px-3 py-2 text-xs text-zinc-200"
        >
          <option value="all">All states</option>
          <option value="true">Active only</option>
          <option value="false">Inactive only</option>
        </select>
      </div>

      {/* Table */}
      {loading ? (
        <div className="h-48 rounded-lg border border-zinc-800 bg-zinc-900/30 animate-pulse" />
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-800 p-10 text-center space-y-2">
          <p className="text-sm font-medium text-zinc-200">No destinations registered</p>
          <p className="text-xs text-zinc-400">
            Destinations are HTTP endpoints that receive webhook events from RelayBox.
          </p>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Destination
          </button>
        </div>
      ) : (
        <div className="rounded-lg border border-zinc-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-900/80 text-zinc-400 border-b border-zinc-800">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Endpoint URL</th>
                <th className="px-4 py-3 font-medium">State</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {items.map((dest) => (
                <tr key={dest.id} className="hover:bg-zinc-900/40">
                  <td className="px-4 py-3 font-medium">
                    <Link
                      href={`/destinations/${dest.id}`}
                      className="text-zinc-100 hover:text-blue-400"
                    >
                      {dest.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 font-mono text-zinc-400 max-w-xs truncate">
                    {dest.url}
                  </td>
                  <td className="px-4 py-3">
                    <ActiveBadge active={dest.isActive} />
                  </td>
                  <td className="px-4 py-3 text-zinc-400">
                    {formatRelativeTime(dest.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        disabled={testingId === dest.id}
                        onClick={() => void handleTest(dest)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300"
                      >
                        <Zap className="w-3 h-3" />
                        {testingId === dest.id ? 'Testing...' : 'Test'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(dest)}
                        className="px-2 py-1 rounded border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300"
                      >
                        {dest.isActive ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(dest)}
                        className="p-1.5 rounded border border-zinc-800 bg-zinc-900 hover:bg-red-950/60 text-zinc-400 hover:text-red-300"
                        title="Delete destination"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="max-w-md w-full rounded-lg border border-zinc-800 bg-zinc-950 p-5 space-y-4">
            <h3 className="text-sm font-semibold text-white">
              Delete destination &ldquo;{deleteTarget.name}&rdquo;?
            </h3>
            <p className="text-xs text-zinc-400">
              This soft-deletes and deactivates the destination so it will no longer receive new events. All historical delivery records and attempt logs are preserved.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-1.5 rounded border border-zinc-800 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDelete()}
                className="px-3 py-1.5 rounded bg-red-600 hover:bg-red-500 text-xs font-medium text-white"
              >
                Delete Destination
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
