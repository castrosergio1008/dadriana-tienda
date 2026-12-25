'use client';

import Image from 'next/image';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import {
  apiErrorMessage,
  jsonAdminRequest,
  parseApiResponse,
  type ProductLineDto,
  type ProductLineListResponse,
} from '@/lib/admin-api';

import { LineForm } from './LineForm';

const PAGE_LIMIT = 50;

const STATUS_OPTIONS = [
  { value: 'all', label: 'Todas' },
  { value: 'active', label: 'Activas' },
  { value: 'inactive', label: 'Inactivas' },
] as const;

type LineListStatus = (typeof STATUS_OPTIONS)[number]['value'];

export function LinesList() {
  const [items, setItems] = useState<ProductLineDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<LineListStatus>('all');
  const [query, setQuery] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  /** `undefined` = no form, `null` = create form, a DTO = edit form. */
  const [formLine, setFormLine] = useState<ProductLineDto | null | undefined>(undefined);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(
    async (
      cursor: string | null,
      activeStatus: LineListStatus,
      activeQuery: string,
      append: boolean,
      signal?: AbortSignal,
    ) => {
      const params = new URLSearchParams({ limit: String(PAGE_LIMIT) });
      if (activeStatus !== 'all') params.set('status', activeStatus);
      if (activeQuery.length > 0) params.set('q', activeQuery);
      if (cursor !== null) params.set('cursor', cursor);
      const response = await fetch(`/api/v1/lines?${params.toString()}`, { signal });
      const payload = await parseApiResponse<ProductLineListResponse>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudieron cargar las líneas.'));
        return;
      }
      setItems((current) => (append ? [...current, ...payload.data.items] : payload.data.items));
      setNextCursor(payload.data.nextCursor);
      setError(null);
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    load(null, status, query, false, controller.signal)
      .catch(() => undefined)
      .finally(() => {
        // A superseded request must not clear the loading state of the new one.
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [status, query, load]);

  const onSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setQuery(searchInput.trim());
    setStatusMessage(null);
  };

  const onSaved = (saved: ProductLineDto) => {
    const wasCreate = formLine === null;
    setFormLine(undefined);
    setStatusMessage(wasCreate ? 'Línea creada correctamente.' : 'Línea guardada correctamente.');
    // Keep the newly saved line visible even when a status/search filter hides it.
    const hiddenByStatus = status !== 'all' && (status === 'active') !== saved.isActive;
    if (hiddenByStatus || query.length > 0) {
      setStatus('all');
      setQuery('');
      setSearchInput('');
    } else {
      void load(null, status, query, false).catch(() => undefined);
    }
  };

  const removeLine = async (line: ProductLineDto) => {
    setDeletingId(line.id);
    setError(null);
    setStatusMessage(null);
    try {
      const response = await fetch(
        `/api/v1/lines/${line.id}`,
        jsonAdminRequest('DELETE', undefined),
      );
      if (response.status === 204) {
        setItems((current) => current.filter((item) => item.id !== line.id));
        setConfirmingId(null);
        setStatusMessage('Línea eliminada.');
        return;
      }
      const payload = await parseApiResponse<unknown>(response);
      setError(apiErrorMessage(payload, 'No se pudo eliminar la línea.'));
    } catch {
      setError('No se pudo eliminar la línea.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section aria-labelledby="lines-title" className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            id="lines-title"
            className="font-[family-name:var(--font-serif)] text-3xl text-ink"
          >
            Líneas
          </h1>
          <div aria-hidden="true" className="mt-3 h-px w-14 bg-accent" />
        </div>
        <button
          type="button"
          onClick={() => {
            setFormLine((current) => (current === null ? undefined : null));
            setError(null);
            setStatusMessage(null);
          }}
          aria-expanded={formLine === null}
          className="rounded-pill bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover"
        >
          {formLine === null ? 'Cerrar formulario' : 'Nueva línea'}
        </button>
      </div>

      <div aria-live="polite" className="sr-only">
        {statusMessage ?? ''}
      </div>
      {error !== null ? (
        <p role="alert" aria-live="assertive" className="rounded-small bg-surface-alt px-3 py-2 text-sm text-ink">
          {error}
        </p>
      ) : null}

      {formLine !== undefined ? (
        <LineForm
          key={formLine === null ? 'create' : formLine.id}
          line={formLine}
          onSaved={onSaved}
          onCancel={() => setFormLine(undefined)}
        />
      ) : null}

      <div className="grid gap-3 sm:grid-cols-[1fr_220px]">
        <form onSubmit={onSearchSubmit} role="search" className="grid gap-1.5">
          <label htmlFor="line-search" className="text-sm font-medium text-ink">
            Buscar
          </label>
          <div className="flex gap-2">
            <input
              id="line-search"
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Buscar por nombre o slug"
              className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
            />
            <button
              type="submit"
              className="rounded-small border border-surface-alt px-4 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
            >
              Buscar
            </button>
          </div>
        </form>
        <div className="grid gap-1.5">
          <label htmlFor="line-status-filter" className="text-sm font-medium text-ink">
            Filtrar por estado
          </label>
          <select
            id="line-status-filter"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as LineListStatus);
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
      </div>

      {loading ? (
        <p className="text-sm text-ink/75">Cargando líneas…</p>
      ) : items.length === 0 ? (
        <p className="rounded-card border border-surface-alt bg-white p-6 text-sm text-ink/75 shadow-soft">
          No hay líneas para este filtro.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-card border border-surface-alt bg-white shadow-soft">
          <table className="min-w-[820px] w-full text-left text-sm">
            <thead>
              <tr className="border-b border-surface-alt text-ink/70">
                <th scope="col" className="px-4 py-3 font-medium">Nombre</th>
                <th scope="col" className="px-4 py-3 font-medium">Slug</th>
                <th scope="col" className="px-4 py-3 font-medium">Estado</th>
                <th scope="col" className="px-4 py-3 font-medium">Posición</th>
                <th scope="col" className="px-4 py-3 font-medium">Productos</th>
                <th scope="col" className="px-4 py-3 font-medium">Banner</th>
                <th scope="col" className="px-4 py-3 font-medium">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {items.map((line) => {
                const isConfirming = confirmingId === line.id;
                return (
                  <tr key={line.id} data-line-id={line.id} className="border-b border-surface-alt last:border-0">
                    <td className="px-4 py-3 font-medium text-ink">{line.name}</td>
                    <td className="px-4 py-3 text-ink/70">{line.slug}</td>
                    <td className="px-4 py-3 text-ink">{line.isActive ? 'Activa' : 'Inactiva'}</td>
                    <td className="px-4 py-3 text-ink">{line.position}</td>
                    <td className="px-4 py-3 text-ink">{line.productCount}</td>
                    <td className="px-4 py-3">
                      {line.banner !== null ? (
                        <div className="relative h-10 w-16 overflow-hidden rounded-small bg-surface-alt">
                          <Image
                            src={line.banner.url}
                            alt={line.banner.alt}
                            fill
                            sizes="64px"
                            className="object-cover"
                          />
                        </div>
                      ) : (
                        <span className="text-xs text-ink/70">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          aria-label={`Editar línea ${line.name}`}
                          onClick={() => {
                            setFormLine(line);
                            setError(null);
                            setStatusMessage(null);
                          }}
                          className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                        >
                          Editar
                        </button>
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              disabled={deletingId === line.id}
                              onClick={() => void removeLine(line)}
                              aria-label={`Confirmar eliminación de ${line.name}`}
                              className="rounded-small bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
                            >
                              {deletingId === line.id ? 'Eliminando…' : 'Confirmar'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmingId(null)}
                              aria-label={`Cancelar eliminación de ${line.name}`}
                              className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                            >
                              Cancelar
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmingId(line.id);
                              setError(null);
                            }}
                            aria-label={`Eliminar línea ${line.name}`}
                            className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                          >
                            Eliminar
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {nextCursor !== null && !loading ? (
        <div>
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => {
              setLoadingMore(true);
              load(nextCursor, status, query, true)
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
