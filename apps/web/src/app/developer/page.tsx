'use client';

import { useCallback, useEffect, useState } from 'react';
import { CopyButton } from '@/components/CopyButton';
import { apiClient, getApiKeyInMemory, setApiKeyInMemory } from '@/lib/api-client';

const SCOPES = ['events:write','events:read','destinations:read','destinations:write','deliveries:read','deliveries:write','operations:read','keys:read','keys:write'];
type KeyRow = { id: string; name: string; prefix: string; scopes: string[]; createdAt: string; lastUsedAt: string | null; revokedAt: string | null };

export default function DeveloperPage() {
  const [credential, setCredential] = useState('');
  const [connected, setConnected] = useState(Boolean(getApiKeyInMemory()));
  const [keys, setKeys] = useState<KeyRow[]>([]);
  const [name, setName] = useState('Local developer');
  const [scopes, setScopes] = useState<string[]>([...SCOPES]);
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try { const result = await apiClient.listApiKeys(); setKeys(result.items); setConnected(true); setError(''); }
    catch (err) { setConnected(false); setError(err instanceof Error ? err.message : 'Unable to load credentials'); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function connect(event: React.FormEvent) {
    event.preventDefault();
    const candidate = credential.trim();
    setApiKeyInMemory(candidate);
    setBusy(true);
    try { const result = await apiClient.listApiKeys(); setKeys(result.items); setConnected(true); setError(''); setCredential(''); }
    catch (err) { setApiKeyInMemory(null); setConnected(false); setError(err instanceof Error ? err.message : 'Unable to connect'); }
    finally { setBusy(false); }
  }
  async function create(bootstrap = false) {
    setBusy(true); setError('');
    try { const created = await apiClient.createApiKey({ name, scopes }, bootstrap); setNewSecret(created.secret); if (bootstrap) { setApiKeyInMemory(created.secret); setConnected(true); } await refresh(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to create key'); }
    finally { setBusy(false); }
  }
  async function revoke(key: KeyRow) {
    if (!window.confirm(`Revoke ${key.name} (${key.prefix})? This takes effect on the next request.`)) return;
    try { await apiClient.revokeApiKey(key.id); await refresh(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to revoke key'); }
  }

  return <div className="max-w-4xl space-y-6">
    <div><h2 className="text-lg font-semibold text-white">Developer & API keys</h2><p className="text-sm text-zinc-400">Keys remain in this page's memory only. Refreshing clears the entered credential.</p></div>
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-4 space-y-3">
      <h3 className="font-medium">Connect dashboard</h3>
      <form onSubmit={connect} className="flex gap-2"><input type="password" autoComplete="off" value={credential} onChange={e=>setCredential(e.target.value)} placeholder="rb_live_…" className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm"/><button disabled={busy||!credential.trim()} className="rounded bg-blue-600 px-3 py-2 text-sm disabled:opacity-50">Connect</button></form>
      <p className="text-xs text-zinc-500">Requires `keys:read` and `keys:write` to manage credentials. Connection state: {connected ? 'connected' : 'not connected'}.</p>
      {!connected && <p className="text-xs text-zinc-400">For a new local install, use “Create first local key” below. It only works when `DEV_BOOTSTRAP_API_KEY=true` and no keys exist.</p>}
    </section>
    {error && <div role="alert" className="rounded border border-red-900 bg-red-950/40 p-3 text-sm text-red-300">{error}</div>}
    {newSecret && <section className="rounded-lg border border-amber-700 bg-amber-950/30 p-4 space-y-2"><h3 className="font-semibold text-amber-200">Copy this key now</h3><p className="text-sm text-amber-100">This secret will not be shown again. Store it in your application secret manager.</p><div className="flex items-center gap-2"><code className="break-all text-xs">{newSecret}</code><CopyButton value={newSecret}/><button onClick={()=>setNewSecret(null)} className="rounded border border-amber-700 px-2 py-1 text-xs">Hide</button></div></section>}
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-4 space-y-4">
      <div><h3 className="font-medium">Create API key</h3><p className="text-xs text-zinc-500">Select only the permissions the application needs.</p></div>
      <input value={name} onChange={e=>setName(e.target.value)} maxLength={100} className="w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm" aria-label="Key name"/>
      <div className="grid gap-2 sm:grid-cols-2">{SCOPES.map(scope=><label key={scope} className="flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={scopes.includes(scope)} onChange={e=>setScopes(old=>e.target.checked?[...old,scope]:old.filter(s=>s!==scope))}/><code>{scope}</code></label>)}</div>
      <div className="flex flex-wrap gap-2"><button disabled={busy||!name.trim()||!scopes.length||!connected} onClick={()=>void create(false)} className="rounded bg-blue-600 px-3 py-2 text-sm disabled:opacity-50">Create key</button>{!keys.length&&<button disabled={busy||!name.trim()||!scopes.length||connected} onClick={()=>void create(true)} className="rounded border border-zinc-700 px-3 py-2 text-sm disabled:opacity-50">Create first local key</button>}</div>
    </section>
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-4"><h3 className="mb-3 font-medium">Existing keys</h3>{keys.length===0?<p className="text-sm text-zinc-500">No credentials available. Connect with a key that has keys:read.</p>:<div className="divide-y divide-zinc-800">{keys.map(key=><div key={key.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><div className="text-sm">{key.name} <code className="ml-1 text-xs text-zinc-400">{key.prefix}</code> {key.revokedAt&&<span className="text-xs text-red-400">Revoked</span>}</div><div className="text-xs text-zinc-500">Created {new Date(key.createdAt).toLocaleString()} · Last used {key.lastUsedAt?new Date(key.lastUsedAt).toLocaleString():'never'} · {key.scopes.join(', ')}</div></div>{!key.revokedAt&&<button onClick={()=>void revoke(key)} className="rounded border border-red-900 px-2 py-1 text-xs text-red-300">Revoke</button>}</div>)}</div>}</section>
    <section className="rounded-lg border border-zinc-800 p-4 text-sm"><h3 className="font-medium">API reference</h3><p className="mt-1 text-zinc-400">Open the <a className="text-blue-400 underline" href="http://localhost:3000/docs" target="_blank">interactive API reference</a> to try routes with bearer authentication. Protected API requests use `Authorization: Bearer …`; CORS is not authentication.</p></section>
  </div>;
}
