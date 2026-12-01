'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, Search, Send } from 'lucide-react';
import { ErrorBanner } from '@/components/ErrorBanner';
import { apiClient } from '@/lib/api-client';
import { formatExactTime, formatRelativeTime } from '@/lib/format';
import type { DeliveryStatus, EventListItem, IngestEventResponse } from '@/types/api';

const SAMPLE_TEMPLATES: Record<string, Record<string, unknown>> = {
  'order.created': {
    orderId: 'ord_1042',
    currency: 'USD',
    amountCents: 4900,
    customerId: 'cus_881',
  },
  'payment.succeeded': {
    paymentId: 'pay_9921',
    orderId: 'ord_1042',
    method: 'card',
    capturedAt: '2026-12-01T14:00:00Z',
  },
  'user.created': {
    userId: 'usr_502',
    email: 'dev@example.com',
    plan: 'starter',
  },
  'invoice.paid': {
    invoiceId: 'inv_310',
    subscriptionId: 'sub_77',
    amountCents: 12000,
  },
};

function EventsPageContent() {
  const searchParams = useSearchParams();
  const [items, setItems] = useState<EventListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const limit = 25;

  const [typeFilter, setTypeFilter] = useState('');
  const [idFilter, setIdFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<DeliveryStatus | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [showSend, setShowSend] = useState(searchParams.get('send') === '1');
  const [eventType, setEventType] = useState('order.created');
  const [payloadText, setPayloadText] = useState(
    JSON.stringify(SAMPLE_TEMPLATES['order.created'], null, 2),
  );
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [ingestResult, setIngestResult] = useState<IngestEventResponse | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.listEvents({
        type: typeFilter || undefined,
        eventId: idFilter || undefined,
        status: statusFilter || undefined,
        limit,
        offset,
      });
      setItems(res.items);
      setTotal(res.total);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [typeFilter, idFilter, statusFilter, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  function applyTemplate(tpl: string) {
    setEventType(tpl);
    setPayloadText(JSON.stringify(SAMPLE_TEMPLATES[tpl] ?? {}, null, 2));
    setJsonError(null);
  }

  async function handleSendEvent(e: React.FormEvent) {
    e.preventDefault();
    setJsonError(null);
    let parsedPayload: unknown;
    try {
      parsedPayload = JSON.parse(payloadText);
      if (typeof parsedPayload !== 'object' || parsedPayload === null || Array.isArray(parsedPayload)) {
        setJsonError('Payload must be a JSON object');
        return;
      }
    } catch {
      setJsonError('Invalid JSON syntax');
      return;
    }

    setSending(true);
    try {
      const res = await apiClient.ingestEvent({
        type: eventType,
        payload: parsedPayload as Record<string, unknown>,
        idempotencyKey: idempotencyKey.trim() || undefined,
      });
      setIngestResult(res);
      setOffset(0);
      await load();
    } catch (err) {
      setError(err);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Event Explorer</h2>
          <p className="text-xs text-zinc-400">
            Ingested events and their fan-out delivery summaries ({total} total).
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowSend((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
        >
          <Send className="w-3.5 h-3.5" />
          Send Test Event
        </button>
      </div>

      <ErrorBanner error={error} onRetry={() => void load()} />

      {showSend && (
        <form
          onSubmit={handleSendEvent}
          className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4 space-y-4"
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-medium text-white">Send Test Event</h3>
              <p className="text-[11px] text-zinc-400">
                Sample templates below are for local demonstration. Events are persisted in PostgreSQL and queued for active destinations.
              </p>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {Object.keys(SAMPLE_TEMPLATES).map((tpl) => (
                <button
                  key={tpl}
                  type="button"
                  onClick={() => applyTemplate(tpl)}
                  className="px-2 py-1 rounded border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-[11px] font-mono text-zinc-300"
                >
                  {tpl}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Event Type</label>
              <input
                required
                value={eventType}
                onChange={(e) => setEventType(e.target.value)}
                placeholder="order.created"
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Idempotency Key (optional)
              </label>
              <input
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
                placeholder="e.g. req-12345"
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">JSON Payload</label>
            <textarea
              rows={6}
              value={payloadText}
              onChange={(e) => setPayloadText(e.target.value)}
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 p-3 text-xs font-mono text-zinc-100"
            />
            {jsonError && <p className="text-xs text-red-400 mt-1">{jsonError}</p>}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowSend(false)}
              className="px-3 py-1.5 rounded-md border border-zinc-800 text-xs text-zinc-300"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={sending}
              className="px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
            >
              {sending ? 'Submitting...' : 'Submit Event'}
            </button>
          </div>
        </form>
      )}

      {ingestResult && (
        <div className="rounded-lg border border-blue-800/70 bg-blue-950/30 p-4 text-xs space-y-2">
          <div className="flex items-center justify-between">
            <strong className="text-blue-200">
              {ingestResult.deduplicated
                ? 'Duplicate Idempotency Key — Returned Existing Event (HTTP 200)'
                : `Event Accepted for Delivery (HTTP 202) — ${ingestResult.deliveriesCreated} delivery record(s) created`}
            </strong>
            <button
              type="button"
              onClick={() => setIngestResult(null)}
              className="text-zinc-400 hover:text-white"
            >
              Dismiss
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-zinc-300">
            <span>
              Event:{' '}
              <Link
                href={`/events/${ingestResult.event.id}`}
                className="font-mono text-blue-400 underline"
              >
                {ingestResult.event.id}
              </Link>
            </span>
            {ingestResult.deliveries.length === 0 ? (
              <span className="text-amber-300">
                No active destinations registered — event persisted with 0 deliveries.
              </span>
            ) : (
              ingestResult.deliveries.map((d) => (
                <Link
                  key={d.id}
                  href={`/deliveries/${d.id}`}
                  className="font-mono px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-blue-300 hover:border-blue-600"
                >
                  Delivery {d.id.slice(0, 10)}… ({d.status})
                </Link>
              ))
            )}
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-2.5" />
          <input
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setOffset(0);
            }}
            placeholder="Filter by event type..."
            className="w-full rounded-md border border-zinc-800 bg-zinc-900/50 pl-9 pr-3 py-2 text-xs text-white"
          />
        </div>
        <input
          value={idFilter}
          onChange={(e) => {
            setIdFilter(e.target.value);
            setOffset(0);
          }}
          placeholder="Filter by Event ID..."
          className="rounded-md border border-zinc-800 bg-zinc-900/50 px-3 py-2 text-xs text-white font-mono"
        />
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as DeliveryStatus | '');
            setOffset(0);
          }}
          className="rounded-md border border-zinc-800 bg-zinc-900/50 px-3 py-2 text-xs text-zinc-200"
        >
          <option value="">All delivery statuses</option>
          <option value="PENDING">Has PENDING</option>
          <option value="PROCESSING">Has PROCESSING</option>
          <option value="SUCCEEDED">Has SUCCEEDED</option>
          <option value="FAILED">Has FAILED</option>
        </select>
      </div>

      {/* Table */}
      {loading ? (
        <div className="h-48 rounded-lg border border-zinc-800 bg-zinc-900/30 animate-pulse" />
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-800 p-10 text-center space-y-2">
          <p className="text-sm font-medium text-zinc-200">No events found</p>
          <p className="text-xs text-zinc-400">
            Send an event into RelayBox to persist it and generate webhook deliveries.
          </p>
          <button
            type="button"
            onClick={() => setShowSend(true)}
            className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white"
          >
            <Send className="w-3.5 h-3.5" />
            Send Test Event
          </button>
        </div>
      ) : (
        <div className="rounded-lg border border-zinc-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-900/80 text-zinc-400 border-b border-zinc-800">
              <tr>
                <th className="px-4 py-3 font-medium">Event ID</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Deliveries</th>
                <th className="px-4 py-3 font-medium">Idempotency Key</th>
                <th className="px-4 py-3 font-medium">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {items.map((ev) => (
                <tr key={ev.id} className="hover:bg-zinc-900/40">
                  <td className="px-4 py-3 font-mono">
                    <Link href={`/events/${ev.id}`} className="text-blue-400 hover:underline">
                      {ev.id}
                    </Link>
                  </td>
                  <td className="px-4 py-3 font-mono text-zinc-100">{ev.type}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="text-zinc-300">{ev.deliverySummary.total} total</span>
                      {ev.deliverySummary.succeeded > 0 && (
                        <span className="text-emerald-400">
                          {ev.deliverySummary.succeeded} ok
                        </span>
                      )}
                      {ev.deliverySummary.failed > 0 && (
                        <span className="text-red-400">
                          {ev.deliverySummary.failed} failed
                        </span>
                      )}
                      {ev.deliverySummary.pending + ev.deliverySummary.processing > 0 && (
                        <span className="text-amber-400">
                          {ev.deliverySummary.pending + ev.deliverySummary.processing} queued
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-zinc-500">
                    {ev.idempotencyKey ?? '—'}
                  </td>
                  <td className="px-4 py-3 text-zinc-400" title={formatExactTime(ev.createdAt)}>
                    {formatRelativeTime(ev.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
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

export default function EventsPage() {
  return (
    <Suspense fallback={<div className="h-48 rounded-lg border border-zinc-800 bg-zinc-900/30 animate-pulse" />}>
      <EventsPageContent />
    </Suspense>
  );
}
