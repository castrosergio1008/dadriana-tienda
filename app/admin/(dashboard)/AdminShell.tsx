'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';

import { jsonAdminRequest } from '@/lib/admin-api';

const NAV_ITEMS = [
  { href: '/admin', label: 'Resumen' },
  { href: '/admin/products', label: 'Productos' },
  { href: '/admin/lines', label: 'Líneas' },
  { href: '/admin/reviews', label: 'Opiniones' },
  { href: '/admin/media', label: 'Medios' },
  { href: '/admin/home', label: 'Home' },
] as const;

/** `/admin` is exact; the rest also match their child routes (e.g. product edit). */
function isNavItemActive(pathname: string, href: string): boolean {
  if (href === '/admin') return pathname === '/admin';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [pendingReviews, setPendingReviews] = useState(0);

  // The queue counter mirrors the AdminSummary pattern: one small fetch, and a
  // `nextCursor` means the real total is larger than the loaded page. A disabled
  // or unreachable API simply leaves the counter at zero (never a 500).
  useEffect(() => {
    let cancelled = false;
    fetch('/api/v1/reviews?status=PENDING&limit=50')
      .then((response) => response.json())
      .then((payload: { ok?: boolean; data?: { items?: unknown[]; nextCursor?: string | null } }) => {
        if (cancelled || payload.ok !== true) return;
        const loaded = payload.data?.items?.length ?? 0;
        setPendingReviews(payload.data?.nextCursor != null ? loaded + 1 : loaded);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const logout = async () => {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      const response = await fetch(
        '/api/v1/admin/logout',
        jsonAdminRequest('POST', undefined),
      );
      if (!response.ok) {
        setLogoutError('No se pudo cerrar la sesión. Inténtalo de nuevo.');
        setLoggingOut(false);
        return;
      }
      router.push('/admin/login');
      router.refresh();
    } catch {
      setLogoutError('No se pudo cerrar la sesión. Inténtalo de nuevo.');
      setLoggingOut(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface text-ink">
      <header data-surface="light" className="border-b border-surface-alt bg-white">
        <div className="mx-auto flex w-full max-w-[var(--content-max)] flex-wrap items-center gap-4 px-5 py-4 md:px-6 lg:px-8">
          <Link
            href="/admin"
            className="rounded-small font-[family-name:var(--font-serif)] text-xl text-ink"
          >
            D&apos;Adriana · Administración
          </Link>
          <nav aria-label="Administración" className="ml-auto">
            <ul className="flex flex-wrap items-center gap-1">
              {NAV_ITEMS.map((item) => {
                const active = isNavItemActive(pathname, item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      className={`rounded-small px-3 py-2 text-sm font-medium transition-colors duration-200 hover:bg-surface-alt hover:text-primary ${
                        active ? 'bg-surface-alt text-primary' : 'text-ink'
                      }`}
                    >
                      {item.label}
                      {item.href === '/admin/reviews' && pendingReviews > 0 ? (
                        <span className="ml-1 rounded-pill bg-accent px-1.5 text-xs font-semibold text-ink">
                          {pendingReviews}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
              <li>
                <button
                  type="button"
                  onClick={logout}
                  disabled={loggingOut}
                  className="rounded-small px-3 py-2 text-sm font-medium text-ink transition-colors duration-200 hover:bg-surface-alt hover:text-primary disabled:opacity-60"
                >
                  {loggingOut ? 'Cerrando…' : 'Cerrar sesión'}
                </button>
              </li>
            </ul>
          </nav>
        </div>
        {logoutError ? (
          <div role="alert" className="mx-auto w-full max-w-[var(--content-max)] px-5 pb-3 md:px-6 lg:px-8">
            <p className="rounded-small bg-surface-alt px-3 py-2 text-sm text-ink">{logoutError}</p>
          </div>
        ) : null}
      </header>
      <main className="mx-auto w-full max-w-[var(--content-max)] px-5 py-8 md:px-6 lg:px-8">
        {children}
      </main>
    </div>
  );
}
