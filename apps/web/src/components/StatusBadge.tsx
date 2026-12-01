import type { DeliveryStatus } from '@/types/api';

const DELIVERY_STYLES: Record<DeliveryStatus, string> = {
  PENDING: 'bg-amber-950/60 text-amber-300 border-amber-800/70',
  PROCESSING: 'bg-blue-950/60 text-blue-300 border-blue-800/70',
  SUCCEEDED: 'bg-emerald-950/60 text-emerald-300 border-emerald-800/70',
  FAILED: 'bg-red-950/60 text-red-300 border-red-800/70',
};

export function StatusBadge({ status }: { status: DeliveryStatus }) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${DELIVERY_STYLES[status]}`}
    >
      {status}
    </span>
  );
}

export function ActiveBadge({ active }: { active: boolean }) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${
        active
          ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800/70'
          : 'bg-zinc-900 text-zinc-400 border-zinc-700'
      }`}
    >
      {active ? 'Active' : 'Inactive'}
    </span>
  );
}
