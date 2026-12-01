export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const absSec = Math.floor(Math.abs(diffMs) / 1000);
  const future = diffMs < 0;

  if (absSec < 5) return 'just now';
  if (absSec < 60) return future ? `in ${absSec}s` : `${absSec}s ago`;
  const min = Math.floor(absSec / 60);
  if (min < 60) return future ? `in ${min}m` : `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return future ? `in ${hr}h` : `${hr}h ago`;
  const day = Math.floor(hr / 24);
  return future ? `in ${day}d` : `${day}d ago`;
}

export function formatExactTime(iso: string): string {
  return new Date(iso).toLocaleString();
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}
