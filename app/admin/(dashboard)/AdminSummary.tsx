'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import {
  apiErrorMessage,
  parseApiResponse,
  type HomeAssignmentsResponse,
  type MediaListResponse,
  type ProductListResponse,
} from '@/lib/admin-api';

type Summary = {
  mediaCount: number;
  /**
   * The list endpoint is cursor-paginated and this screen loads one page
   * (`limit=100`), so a `nextCursor` means the real total is larger than
   * `mediaCount`; the UI renders it as `100+` instead of an exact figure.
   */
  mediaCountExact: boolean;
  assignedMediaCount: number;
  heroCount: number;
  highlightCount: number;
  activeSlots: string[];
  lastMediaLabel: string | null;
  publishedProductCount: number;
  publishedProductCountExact: boolean;
};

function buildSummary(
  media: MediaListResponse,
  assignments: HomeAssignmentsResponse,
  products: ProductListResponse,
): Summary {
  const assignedIds = new Set(assignments.assignments.map((item) => item.mediaId));
  const slots = new Set(assignments.assignments.map((item) => item.slot));
  return {
    mediaCount: media.items.length,
    mediaCountExact: media.nextCursor === null,
    assignedMediaCount: assignedIds.size,
    heroCount: assignments.assignments.filter((item) => item.slot === 'HERO_DESKTOP').length,
    highlightCount: assignments.assignments.filter((item) => item.slot === 'HIGHLIGHT').length,
    activeSlots: [...slots].sort(),
    lastMediaLabel:
      media.items[0]?.alt ?? media.items[0]?.mimeType ?? null,
    publishedProductCount: products.items.length,
    publishedProductCountExact: products.nextCursor === null,
  };
}

export function AdminSummary() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      try {
        const [mediaResponse, assignmentsResponse, productsResponse] = await Promise.all([
          fetch('/api/v1/media?limit=100', { signal: controller.signal }),
          fetch('/api/v1/home/assignments', { signal: controller.signal }),
          fetch('/api/v1/products?status=published&limit=100', { signal: controller.signal }),
        ]);
        const mediaPayload = await parseApiResponse<MediaListResponse>(mediaResponse);
        const assignmentsPayload =
          await parseApiResponse<HomeAssignmentsResponse>(assignmentsResponse);
        const productsPayload = await parseApiResponse<ProductListResponse>(productsResponse);
        if (!mediaPayload.ok || !assignmentsPayload.ok || !productsPayload.ok) {
          const failed = !mediaPayload.ok
            ? mediaPayload
            : !assignmentsPayload.ok
              ? assignmentsPayload
              : productsPayload;
          setError(apiErrorMessage(failed, 'No se pudo cargar el resumen.'));
          setLoading(false);
          return;
        }
        setSummary(
          buildSummary(mediaPayload.data, assignmentsPayload.data, productsPayload.data),
        );
      } catch {
        setError('No se pudo cargar el resumen.');
      }
      setLoading(false);
    };
    void load();
    return () => controller.abort();
  }, []);

  if (loading) {
    return <p className="text-sm text-ink/75">Cargando resumen…</p>;
  }

  if (error !== null) {
    return (
      <div role="alert" className="rounded-card border border-surface-alt bg-white p-6 shadow-soft">
        <h1 className="font-[family-name:var(--font-serif)] text-2xl text-ink">Resumen</h1>
        <p className="mt-3 text-sm text-ink">{error}</p>
        <Link
          href="/admin/login"
          className="mt-4 inline-block rounded-small px-3 py-2 text-sm font-medium text-primary underline"
        >
          Ir a iniciar sesión
        </Link>
      </div>
    );
  }

  if (summary === null) return null;

  const cards = [
    {
      label: 'Medios en la biblioteca',
      value: summary.mediaCountExact ? String(summary.mediaCount) : `${summary.mediaCount}+`,
    },
    { label: 'Medios asignados', value: String(summary.assignedMediaCount) },
    { label: 'Diapositivas (desktop)', value: String(summary.heroCount) },
    { label: 'Destacados asignados', value: String(summary.highlightCount) },
    {
      label: 'Productos publicados',
      value: summary.publishedProductCountExact
        ? String(summary.publishedProductCount)
        : `${summary.publishedProductCount}+`,
    },
  ];

  return (
    <section aria-labelledby="summary-title" className="grid gap-6">
      <div>
        <h1
          id="summary-title"
          className="font-[family-name:var(--font-serif)] text-3xl text-ink"
        >
          Resumen
        </h1>
        <div aria-hidden="true" className="mt-3 h-px w-14 bg-accent" />
      </div>

      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <li
            key={card.label}
            className="rounded-card border border-surface-alt bg-white p-5 shadow-soft"
          >
            <p className="text-sm text-ink/75">{card.label}</p>
            <p className="mt-2 font-[family-name:var(--font-serif)] text-3xl text-ink">
              {card.value}
            </p>
          </li>
        ))}
      </ul>

      <div className="rounded-card border border-surface-alt bg-white p-5 shadow-soft">
        <h2 className="font-[family-name:var(--font-serif)] text-xl text-ink">
          Actividad reciente
        </h2>
        <p className="mt-2 text-sm text-ink/75">
          {summary.lastMediaLabel !== null
            ? `Último medio añadido: ${summary.lastMediaLabel}`
            : 'Aún no hay medios en la biblioteca.'}
        </p>
        <p className="mt-1 text-sm text-ink/75">
          Slots activos: {summary.activeSlots.length > 0 ? summary.activeSlots.join(', ') : 'ninguno'}
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link
            href="/admin/media"
            className="rounded-pill bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover"
          >
            Subir un medio
          </Link>
          <Link
            href="/admin/home"
            className="rounded-pill border border-primary px-5 py-2.5 text-sm font-semibold text-primary transition-colors duration-200 hover:bg-surface-alt"
          >
            Editar el Home
          </Link>
        </div>
      </div>
    </section>
  );
}
