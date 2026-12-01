'use client';

import { CopyButton } from './CopyButton';

export function JsonViewer({
  data,
  title = 'JSON Payload',
}: {
  data: unknown;
  title?: string;
}) {
  const formatted = JSON.stringify(data, null, 2);

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-800 bg-zinc-900/60">
        <span className="text-xs font-medium text-zinc-400">{title}</span>
        <CopyButton value={formatted} label="Copy JSON" />
      </div>
      <pre className="p-3 text-xs font-mono text-zinc-200 overflow-x-auto max-h-96 leading-relaxed">
        {formatted}
      </pre>
    </div>
  );
}
