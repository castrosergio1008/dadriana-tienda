'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import { ReviewStars } from '@/components/ReviewStars';
import {
  apiErrorMessage,
  jsonAdminRequest,
  parseApiResponse,
} from '@/lib/admin-api';
import type {
  AdminReviewDto,
  AdminReviewListResponse,
} from '@/lib/review-contract';

// Admin review moderation (DD-CAT-02 section 4.6.2/4.6.3). The same component
// powers the `/admin/reviews` queue and the inline section of the product
// screen, so the actions and the audit behaviour never diverge.

const STATUS_OPTIONS = [
  { value: 'PENDING', label: 'Pendientes' },
  { value: 'APPROVED', label: 'Aprobadas' },
  { value: 'REJECTED', label: 'Rechazadas' },
  { value: 'all', label: 'Todas' },
] as const;

const STATUS_LABELS: Record<AdminReviewDto['status'], string> = {
  PENDING: 'Pendiente',
  APPROVED: 'Aprobada',
  REJECTED: 'Rechazada',
};

type ReviewsModerationProps = {
  /** Fixes the list to one product (product screen) instead of the whole queue. */
  productId?: string;
  initialStatus?: string;
  showStatusFilter?: boolean;
  limit?: number;
  title?: string;
};

export function ReviewsModeration({
  productId,
  initialStatus = 'PENDING',
  showStatusFilter = true,
  limit = 20,
  title = 'Opiniones',
}: ReviewsModerationProps) {
  const [items, setItems] = useState<AdminReviewDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<string>(initialStatus);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingFocusId, setPendingFocusId] = useState<string | null>(null);

  const load = useCallback(
    async (
      cursor: string | null,
      activeStatus: string,
      append: boolean,
      signal?: AbortSignal,
    ) => {
      const params = new URLSearchParams({ limit: String(limit), status: activeStatus });
      if (productId !== undefined && productId.length > 0) {
        params.set('productId', productId);
      }
      if (cursor !== null) params.set('cursor', cursor);
      const response = await fetch(`/api/v1/reviews?${params.toString()}`, { signal });
      const payload = await parseApiResponse<AdminReviewListResponse>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudieron cargar las opiniones.'));
        return;
      }
      setItems((current) => (append ? [...current, ...payload.data.items] : payload.data.items));
      setNextCursor(payload.data.nextCursor);
      setError(null);
    },
    [limit, productId],
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    load(null, status, false, controller.signal)
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [status, load]);

  // After a deletion the focus returns to the next card so keyboard users are
  // not dropped at the top of the page.
  useEffect(() => {
    if (pendingFocusId === null) return;
    const target = document.querySelector<HTMLElement>(
      `[data-review-id="${pendingFocusId}"] button`,
    );
    target?.focus();
    setPendingFocusId(null);
  }, [items, pendingFocusId]);

  const moderate = async (review: AdminReviewDto, body: { status?: AdminReviewDto['status']; verifiedPurchase?: boolean }) => {
    setBusyId(review.id);
    setError(null);
    setStatusMessage(null);
    try {
      const response = await fetch(
        `/api/v1/reviews/${review.id}`,
        jsonAdminRequest('PATCH', body),
      );
      const payload = await parseApiResponse<AdminReviewDto>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudo actualizar la opinión.'));
        return;
      }
      setStatusMessage('Opinión actualizada.');
      await load(null, status, false).catch(() => undefined);
    } catch {
      setError('No se pudo actualizar la opinión.');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (review: AdminReviewDto) => {
    const index = items.findIndex((item) => item.id === review.id);
    const next = items[index + 1] ?? items[0] ?? null;
    setBusyId(review.id);
    setError(null);
    setStatusMessage(null);
    try {
      const response = await fetch(
        `/api/v1/reviews/${review.id}`,
        jsonAdminRequest('DELETE', undefined),
      );
      if (response.status !== 204) {
        const payload = await parseApiResponse<unknown>(response);
        setError(
          apiErrorMessage(payload, 'No se pudo eliminar la opinión.'),
        );
        return;
      }
      setConfirmingId(null);
      setStatusMessage('Opinión eliminada.');
      setPendingFocusId(next?.id ?? null);
      await load(null, status, false).catch(() => undefined);
    } catch {
      setError('No se pudo eliminar la opinión.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-labelledby="reviews-moderation-title" className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1
            id="reviews-moderation-title"
            className="font-[family-name:var(--font-serif)] text-3xl text-ink"
          >
            {title}
          </h1>
          <div aria-hidden="true" className="mt-3 h-px w-14 bg-accent" />
        </div>
        {productId !== undefined ? (
          <Link
            href={`/admin/reviews?productId=${productId}`}
            className="rounded-small text-sm font-medium text-primary underline decoration-accent/60 underline-offset-4 hover:decoration-primary"
          >
            Ver todas las opiniones del producto
          </Link>
        ) : null}
      </div>

      {showStatusFilter ? (
        <div className="grid gap-1.5 sm:grid-cols-[220px]">
          <label htmlFor="review-status-filter" className="text-sm font-medium text-ink">
            Filtrar por estado
          </label>
          <select
            id="review-status-filter"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setStatusMessage(null);
            }}
            className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div aria-live="polite" className="sr-only">
        {statusMessage ?? ''}
      </div>
      {error !== null ? (
        <p role="alert" className="rounded-small bg-surface-alt px-3 py-2 text-sm text-ink">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-ink/75">Cargando opiniones…</p>
      ) : items.length === 0 ? (
        <p className="rounded-card border border-surface-alt bg-white p-6 text-sm text-ink/75 shadow-soft">
          No hay opiniones para este filtro.
        </p>
      ) : (
        <ul className="grid gap-4">
          {items.map((review) => {
            const isConfirming = confirmingId === review.id;
            const busy = busyId === review.id;
            return (
              <li
                key={review.id}
                data-review-id={review.id}
                data-review-card=""
                className="rounded-card border border-surface-alt bg-white p-5 shadow-soft"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <ReviewStars
                      rating={review.rating}
                      label={`${review.rating} de 5 estrellas`}
                    />
                    <span className="rounded-small bg-surface-alt px-2 py-1 text-xs font-medium text-ink">
                      {STATUS_LABELS[review.status]}
                    </span>
                    {review.verifiedPurchase ? (
                      <span className="rounded-small bg-surface-alt px-2 py-1 text-xs font-medium text-primary">
                        Compra verificada
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-ink/70">{review.createdAt.slice(0, 10)}</p>
                </div>

                <h2 className="mt-3 font-[family-name:var(--font-serif)] text-lg text-ink">
                  {review.title}
                </h2>
                <p className="mt-1 text-sm text-ink">{review.body}</p>
                <p className="mt-3 text-xs text-ink/70">
                  Por {review.authorName}
                  {review.authorEmail !== null ? ` · ${review.authorEmail}` : ''} · Producto:{' '}
                  <Link
                    href={`/admin/products/${review.product.id}`}
                    className="text-primary underline decoration-accent/60 underline-offset-4"
                  >
                    {review.product.slug}
                  </Link>
                  {review.product.deletedAt !== null ? ' · producto eliminado' : ''}
                </p>

                <div className="mt-4 flex flex-wrap gap-2">
                  {review.status !== 'APPROVED' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void moderate(review, { status: 'APPROVED' })}
                      className="rounded-small bg-primary px-3 py-2 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover disabled:opacity-60"
                    >
                      Aprobar
                    </button>
                  ) : null}
                  {review.status !== 'REJECTED' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void moderate(review, { status: 'REJECTED' })}
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink transition-colors duration-200 hover:bg-surface-alt disabled:opacity-60"
                    >
                      Rechazar
                    </button>
                  ) : null}
                  {review.status !== 'PENDING' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void moderate(review, { status: 'PENDING' })}
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink transition-colors duration-200 hover:bg-surface-alt disabled:opacity-60"
                    >
                      Reabrir
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void moderate(review, { verifiedPurchase: !review.verifiedPurchase })
                    }
                    className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink transition-colors duration-200 hover:bg-surface-alt disabled:opacity-60"
                  >
                    {review.verifiedPurchase
                      ? 'Desmarcar compra verificada'
                      : 'Marcar compra verificada'}
                  </button>
                  {isConfirming ? (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void remove(review)}
                        className="rounded-small bg-primary px-3 py-2 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover disabled:opacity-60"
                      >
                        Confirmar eliminación
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingId(null)}
                        className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink transition-colors duration-200 hover:bg-surface-alt"
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmingId(review.id);
                        setError(null);
                      }}
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink transition-colors duration-200 hover:bg-surface-alt"
                    >
                      Eliminar
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {nextCursor !== null && !loading ? (
        <div>
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => {
              setLoadingMore(true);
              load(nextCursor, status, true)
                .catch(() => undefined)
                .finally(() => setLoadingMore(false));
            }}
            className="rounded-pill border border-primary px-5 py-2.5 text-sm font-semibold text-primary transition-colors duration-200 hover:bg-surface-alt disabled:opacity-60"
          >
            {loadingMore ? 'Cargando…' : 'Cargar más'}
          </button>
        </div>
      ) : null}
    </section>
  );
}
