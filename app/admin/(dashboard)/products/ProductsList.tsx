'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import {
  apiErrorMessage,
  jsonAdminRequest,
  parseApiResponse,
  type ProductDto,
  type ProductLineDto,
  type ProductLineListResponse,
  type ProductListResponse,
} from '@/lib/admin-api';
import type { ProductListStatus } from '@/lib/product-pagination';
import { formatPriceCents, resolveDisplayPrice } from '@/lib/price-format';

const PAGE_LIMIT = 50;

const STATUS_OPTIONS: ReadonlyArray<{ value: ProductListStatus; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'published', label: 'Publicados' },
  { value: 'draft', label: 'Borradores' },
  { value: 'unavailable', label: 'Agotados' },
];

function statusLabel(product: ProductDto): string {
  return product.published ? 'Publicado' : 'Borrador';
}

function availabilityLabel(product: ProductDto): string {
  return product.available ? 'Disponible' : 'Agotado';
}

// DD-CAT-V2 M1: the resolved brand wins; the legacy text is the fallback.
function displayBrand(product: ProductDto): string {
  return product.brandName ?? product.brand;
}

// DD-CAT-V2 M4: the structured price is formatted; the label is the fallback.
function displayPrice(product: ProductDto): string {
  if (product.priceCents !== null && product.priceCents !== undefined) {
    // BigInt, never Number: prices above 2^53 cents would lose precision.
    return formatPriceCents(BigInt(product.priceCents), product.currency ?? 'COP');
  }
  return resolveDisplayPrice(null, product.priceLabel, product.currency ?? 'COP') ?? '—';
}

export function ProductsList({ initialLine = '' }: { initialLine?: string }) {
  const router = useRouter();
  const [items, setItems] = useState<ProductDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<ProductListStatus>('all');
  const [query, setQuery] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [lineFilter, setLineFilter] = useState(initialLine);
  const [lines, setLines] = useState<ProductLineDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createBrand, setCreateBrand] = useState('');
  const [createPriceLabel, setCreatePriceLabel] = useState('');
  const [createLineId, setCreateLineId] = useState('');
  const [creatingBusy, setCreatingBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);

  const load = useCallback(
    async (
      cursor: string | null,
      activeStatus: ProductListStatus,
      activeQuery: string,
      activeLine: string,
      append: boolean,
      signal?: AbortSignal,
    ) => {
      const params = new URLSearchParams({ limit: String(PAGE_LIMIT) });
      if (activeStatus !== 'all') params.set('status', activeStatus);
      if (activeQuery.length > 0) params.set('q', activeQuery);
      if (activeLine.length > 0) params.set('line', activeLine);
      if (cursor !== null) params.set('cursor', cursor);
      const response = await fetch(`/api/v1/products?${params.toString()}`, { signal });
      const payload = await parseApiResponse<ProductListResponse>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudieron cargar los productos.'));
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
    load(null, status, query, lineFilter, false, controller.signal)
      .catch(() => undefined)
      .finally(() => {
        // A superseded request must not clear the loading state of the new one.
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [status, query, lineFilter, load]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/lines?status=active&limit=100', { signal: controller.signal })
      .then((response) => parseApiResponse<ProductLineListResponse>(response))
      .then((payload) => {
        if (!controller.signal.aborted && payload.ok) setLines(payload.data.items);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const onSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setQuery(searchInput.trim());
    setStatusMessage(null);
  };

  const togglePublished = async (product: ProductDto) => {
    setPublishingId(product.id);
    setError(null);
    setStatusMessage(null);
    try {
      const response = await fetch(
        `/api/v1/products/${product.id}`,
        jsonAdminRequest('PATCH', { published: !product.published }),
      );
      const payload = await parseApiResponse<ProductDto>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudo actualizar el estado del producto.'));
        return;
      }
      setItems((current) =>
        current.map((item) => (item.id === product.id ? payload.data : item)),
      );
      setStatusMessage(
        payload.data.published ? 'Producto publicado.' : 'Producto despublicado.',
      );
    } catch {
      setError('No se pudo actualizar el estado del producto.');
    } finally {
      setPublishingId(null);
    }
  };

  const removeProduct = async (product: ProductDto) => {
    setDeletingId(product.id);
    setError(null);
    setStatusMessage(null);
    try {
      const response = await fetch(
        `/api/v1/products/${product.id}`,
        jsonAdminRequest('DELETE', undefined),
      );
      // A successful delete is a 204 with no JSON body.
      if (response.status === 204) {
        setItems((current) => current.filter((item) => item.id !== product.id));
        setConfirmingId(null);
        setStatusMessage('Producto eliminado.');
        return;
      }
      const payload = await parseApiResponse<unknown>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudo eliminar el producto.'));
      }
    } catch {
      setError('No se pudo eliminar el producto.');
    } finally {
      setDeletingId(null);
    }
  };

  const onLineFilterChange = (nextLine: string) => {
    setLineFilter(nextLine);
    setStatusMessage(null);
    // Reflect the filter in the URL so `?line=<slug>` can be shared/reloaded.
    const params = new URLSearchParams();
    if (nextLine.length > 0) params.set('line', nextLine);
    const suffix = params.toString();
    router.replace(
      suffix.length > 0 ? `/admin/products?${suffix}` : '/admin/products',
      { scroll: false },
    );
  };

  const createProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreatingBusy(true);
    setCreateError(null);
    try {
      const response = await fetch(
        '/api/v1/products',
        jsonAdminRequest('POST', {
          name: createName,
          brand: createBrand,
          priceLabel: createPriceLabel,
          ...(createLineId.length > 0 ? { lineId: createLineId } : {}),
        }),
      );
      const payload = await parseApiResponse<ProductDto>(response);
      if (!payload.ok) {
        setCreateError(apiErrorMessage(payload, 'No se pudo crear el producto.'));
        return;
      }
      setCreating(false);
      setCreateName('');
      setCreateBrand('');
      setCreatePriceLabel('');
      setCreateLineId('');
      router.push(`/admin/products/${payload.data.id}`);
      router.refresh();
    } catch {
      setCreateError('No se pudo crear el producto.');
    } finally {
      setCreatingBusy(false);
    }
  };

  return (
    <section aria-labelledby="products-title" className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            id="products-title"
            className="font-[family-name:var(--font-serif)] text-3xl text-ink"
          >
            Productos
          </h1>
          <div aria-hidden="true" className="mt-3 h-px w-14 bg-accent" />
        </div>
        <button
          type="button"
          onClick={() => {
            setCreating((current) => !current);
            setCreateError(null);
          }}
          aria-expanded={creating}
          className="rounded-pill bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover"
        >
          {creating ? 'Cerrar formulario' : 'Nuevo producto'}
        </button>
      </div>

      <div aria-live="polite" className="sr-only">
        {statusMessage ?? ''}
      </div>
      {error !== null ? (
        <p role="alert" className="rounded-small bg-surface-alt px-3 py-2 text-sm text-ink">
          {error}
        </p>
      ) : null}

      {creating ? (
        <form
          onSubmit={createProduct}
          aria-labelledby="new-product-title"
          className="grid gap-4 rounded-card border border-surface-alt bg-white p-5 shadow-soft"
        >
          <h2
            id="new-product-title"
            className="font-[family-name:var(--font-serif)] text-xl text-ink"
          >
            Nuevo producto
          </h2>
          <div className="grid gap-4 md:grid-cols-4">
            <div className="grid gap-1.5">
              <label htmlFor="create-name" className="text-sm font-medium text-ink">
                Nombre
              </label>
              <input
                id="create-name"
                type="text"
                required
                maxLength={200}
                value={createName}
                onChange={(event) => setCreateName(event.target.value)}
                className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
              />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="create-brand" className="text-sm font-medium text-ink">
                Marca
              </label>
              <input
                id="create-brand"
                type="text"
                required
                maxLength={120}
                value={createBrand}
                onChange={(event) => setCreateBrand(event.target.value)}
                className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
              />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="create-price" className="text-sm font-medium text-ink">
                Precio (texto)
              </label>
              <input
                id="create-price"
                type="text"
                maxLength={60}
                value={createPriceLabel}
                onChange={(event) => setCreatePriceLabel(event.target.value)}
                placeholder="$ 45.000"
                className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
              />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="create-line" className="text-sm font-medium text-ink">
                Línea (opcional)
              </label>
              <select
                id="create-line"
                value={createLineId}
                onChange={(event) => setCreateLineId(event.target.value)}
                className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
              >
                <option value="">Sin línea</option>
                {lines.map((line) => (
                  <option key={line.id} value={line.id}>
                    {line.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {createError !== null ? (
            <p role="alert" className="rounded-small bg-surface-alt px-3 py-2 text-sm text-ink">
              {createError}
            </p>
          ) : null}
          <div>
            <button
              type="submit"
              disabled={creatingBusy}
              className="rounded-pill bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover disabled:opacity-60"
            >
              {creatingBusy ? 'Creando…' : 'Crear producto'}
            </button>
          </div>
        </form>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-[1fr_220px] lg:grid-cols-[1fr_220px_220px]">
        <form onSubmit={onSearchSubmit} role="search" className="grid gap-1.5">
          <label htmlFor="product-search" className="text-sm font-medium text-ink">
            Buscar
          </label>
          <div className="flex gap-2">
            <input
              id="product-search"
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Buscar por nombre, marca o slug"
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
          <label htmlFor="status-filter" className="text-sm font-medium text-ink">
            Filtrar por estado
          </label>
          <select
            id="status-filter"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as ProductListStatus);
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
        <div className="grid gap-1.5">
          <label htmlFor="line-filter" className="text-sm font-medium text-ink">
            Filtrar por línea
          </label>
          <select
            id="line-filter"
            value={lineFilter}
            onChange={(event) => onLineFilterChange(event.target.value)}
            className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
          >
            <option value="">Todas las líneas</option>
            <option value="none">Sin línea</option>
            {lines.map((line) => (
              <option key={line.id} value={line.slug}>
                {line.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-ink/75">Cargando productos…</p>
      ) : items.length === 0 ? (
        <p className="rounded-card border border-surface-alt bg-white p-6 text-sm text-ink/75 shadow-soft">
          No hay productos para este filtro.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-card border border-surface-alt bg-white shadow-soft">
          <table className="min-w-[940px] w-full text-left text-sm">
            <thead>
              <tr className="border-b border-surface-alt text-ink/70">
                <th scope="col" className="px-4 py-3 font-medium">Nombre</th>
                <th scope="col" className="px-4 py-3 font-medium">Marca</th>
                <th scope="col" className="px-4 py-3 font-medium">Línea</th>
                <th scope="col" className="px-4 py-3 font-medium">Slug</th>
                <th scope="col" className="px-4 py-3 font-medium">Precio</th>
                <th scope="col" className="px-4 py-3 font-medium">Estado</th>
                <th scope="col" className="px-4 py-3 font-medium">Disponible</th>
                <th scope="col" className="px-4 py-3 font-medium">Imágenes</th>
                <th scope="col" className="px-4 py-3 font-medium">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {items.map((product) => {
                const isConfirming = confirmingId === product.id;
                return (
                  <tr key={product.id} className="border-b border-surface-alt last:border-0">
                    <td className="px-4 py-3 font-medium text-ink">{product.name}</td>
                    <td className="px-4 py-3 text-ink">{displayBrand(product)}</td>
                    <td className="px-4 py-3 text-ink">{product.line?.name ?? '—'}</td>
                    <td className="px-4 py-3 text-ink/70">{product.slug}</td>
                    <td className="px-4 py-3 text-ink">{displayPrice(product)}</td>
                    <td className="px-4 py-3 text-ink">{statusLabel(product)}</td>
                    <td className="px-4 py-3 text-ink">{availabilityLabel(product)}</td>
                    <td className="px-4 py-3 text-ink">{product.gallery.length}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={publishingId === product.id}
                          onClick={() => void togglePublished(product)}
                          aria-label={
                            product.published
                              ? `Despublicar ${product.name}`
                              : `Publicar ${product.name}`
                          }
                          className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt disabled:opacity-60"
                        >
                          {publishingId === product.id
                            ? 'Actualizando…'
                            : product.published
                              ? 'Despublicar'
                              : 'Publicar'}
                        </button>
                        <Link
                          href={`/admin/products/${product.id}`}
                          aria-label={`Editar ${product.name}`}
                          className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                        >
                          Editar
                        </Link>
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              disabled={deletingId === product.id}
                              onClick={() => void removeProduct(product)}
                              aria-label={`Confirmar eliminación de ${product.name}`}
                              className="rounded-small bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
                            >
                              {deletingId === product.id ? 'Eliminando…' : 'Confirmar'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmingId(null)}
                              aria-label={`Cancelar eliminación de ${product.name}`}
                              className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                            >
                              Cancelar
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmingId(product.id);
                              setError(null);
                            }}
                            disabled={product.published}
                            title={
                              product.published
                                ? 'Los productos publicados no se pueden eliminar'
                                : undefined
                            }
                            aria-label={`Eliminar ${product.name}`}
                            className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt disabled:cursor-not-allowed disabled:opacity-50"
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
              load(nextCursor, status, query, lineFilter, true)
                .catch(() => undefined)
                .finally(() => setLoadingMore(false));
            }}
            className="rounded-pill border border-primary px-5 py-2.5 text-sm font-semibold text-primary hover:bg-surface-alt disabled:opacity-60"
          >
            {loadingMore ? 'Cargando…' : 'Cargar más'}
          </button>
        </div>
      ) : null}
    </section>
  );
}
