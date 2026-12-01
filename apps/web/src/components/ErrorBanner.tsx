import { AlertTriangle } from 'lucide-react';
import { ApiClientError } from '@/lib/api-client';

export function ErrorBanner({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  if (!error) return null;

  const message =
    error instanceof ApiClientError
      ? error.message
      : error instanceof Error
        ? error.message
        : 'An unexpected error occurred';

  const details =
    error instanceof ApiClientError && error.details ? error.details : undefined;

  return (
    <div
      role="alert"
      className="rounded-lg border border-red-900/80 bg-red-950/40 p-4 text-sm text-red-200 flex items-start justify-between gap-4"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
        <div>
          <p className="font-medium text-red-100">{message}</p>
          {details && details.length > 0 && (
            <ul className="mt-1.5 list-disc list-inside text-xs text-red-300 space-y-0.5">
              {details.map((d, i) => (
                <li key={i}>
                  {d.path ? <span className="font-mono">{d.path}: </span> : null}
                  {d.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-3 py-1 rounded text-xs font-medium bg-red-900/60 hover:bg-red-800/70 text-red-100 shrink-0"
        >
          Retry
        </button>
      )}
    </div>
  );
}
