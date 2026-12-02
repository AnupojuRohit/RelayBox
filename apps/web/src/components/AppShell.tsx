'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  ExternalLink,
  LayoutDashboard,
  KeyRound,
  Menu,
  Radio,
  Send,
  Server,
  Webhook,
  X,
} from 'lucide-react';
import { apiClient, RECEIVER_URL } from '@/lib/api-client';
import type { SystemHealth } from '@/types/api';

const NAV_ITEMS = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/events', label: 'Events', icon: Send },
  { href: '/destinations', label: 'Destinations', icon: Webhook },
  { href: '/deliveries', label: 'Deliveries', icon: Activity },
  { href: '/system', label: 'System Health', icon: Server },
  { href: '/developer', label: 'Developer & API keys', icon: KeyRound },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [apiReachable, setApiReachable] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const res = await apiClient.getSystemHealth();
        if (active) {
          setHealth(res);
          setApiReachable(true);
        }
      } catch {
        if (active) {
          setHealth(null);
          setApiReachable(false);
        }
      }
    };
    void check();
    const id = setInterval(check, 15_000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  const currentNav =
    NAV_ITEMS.find((item) =>
      item.href === '/' ? pathname === '/' : pathname.startsWith(item.href),
    ) ?? NAV_ITEMS[0]!;

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="px-4 py-4 border-b border-zinc-800 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-blue-600 flex items-center justify-center">
            <Radio className="w-4 h-4 text-white" />
          </div>
          <div>
            <div className="text-sm font-semibold text-white tracking-tight">RelayBox</div>
            <div className="text-[11px] text-zinc-400">Local Dev Instance</div>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1 text-zinc-400 hover:text-white"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const isActive =
            item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-zinc-800/90 text-white'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="p-3 border-t border-zinc-800 space-y-2">
        <a
          href={RECEIVER_URL}
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-between px-3 py-2 rounded-md text-xs font-medium bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white hover:border-zinc-700 transition-colors"
        >
          <span>Local Receiver UI</span>
          <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
        </a>
        <div className="px-3 py-1.5 text-[11px] text-zinc-500">
          Environment: <span className="text-zinc-300 font-mono">localhost</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-zinc-950 text-zinc-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 border-r border-zinc-800 bg-zinc-950">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-64 bg-zinc-950 border-r border-zinc-800 z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 border-b border-zinc-800 px-4 lg:px-6 flex items-center justify-between bg-zinc-950/80 backdrop-blur sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded border border-zinc-800 text-zinc-400 hover:text-white"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="text-sm font-semibold text-zinc-100">{currentNav.label}</h1>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/system"
              className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs border border-zinc-800 bg-zinc-900 hover:border-zinc-700"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  apiReachable === null
                    ? 'bg-zinc-500'
                    : apiReachable && health?.worker.status === 'healthy'
                      ? 'bg-emerald-400'
                      : apiReachable
                        ? 'bg-amber-400'
                        : 'bg-red-500'
                }`}
              />
              <span className="text-zinc-300">
                {apiReachable === null
                  ? 'Checking...'
                  : !apiReachable
                    ? 'API Offline'
                    : health?.worker.status === 'healthy'
                      ? `API + Worker (${health.worker.activeWorkers})`
                      : 'API Online (Worker Offline)'}
              </span>
            </Link>
            <Link
              href="/events?send=1"
              className="px-3 py-1.5 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
            >
              Send Test Event
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
