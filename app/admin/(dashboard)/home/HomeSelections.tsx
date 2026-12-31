'use client';

import { useEffect, useMemo, useState } from 'react';

import {
  apiErrorMessage,
  jsonAdminRequest,
  parseApiResponse,
  type HomeSelectionEntry,
  type HomeSelectionProductDto,
  type HomeSelectionsResponse,
} from '@/lib/admin-api';

type SelectionKey = 'masVendidos' | 'masReferenciados';

type SelectionState = {
  masVendidos: HomeSelectionEntry[];
  masReferenciados: HomeSelectionEntry[];
  showPricesInHome: boolean;
};

const EMPTY_STATE: SelectionState = {
  masVendidos: [],
  masReferenciados: [],
  showPricesInHome: false,
};

function moveItem<T>(items: readonly T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (target < 0 || target >= items.length) return [...items];
  const next = [...items];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

function productLabel(product: HomeSelectionProductDto): string {
  const brand = product.brandName ? ` · ${product.brandName}` : '';
  return `${product.name}${brand}`;
}

function SelectionEditor({
  title,
  description,
  id,
  items,
  products,
  onChange,
}: {
  title: string;
  description: string;
  id: SelectionKey;
  items: readonly HomeSelectionEntry[];
  products: readonly HomeSelectionProductDto[];
  onChange: (next: HomeSelectionEntry[]) => void;
}) {
  const [selectedSlug, setSelectedSlug] = useState('');

  const productsBySlug = useMemo(
    () => new Map(products.map((product) => [product.slug, product])),
    [products],
  );

  const availableToAdd = useMemo(() => {
    const selected = new Set(items.map((item) => item.slug));
    return products.filter((product) => !selected.has(product.slug));
  }, [items, products]);

  useEffect(() => {
    if (selectedSlug === '') return;
    if (!availableToAdd.some((product) => product.slug === selectedSlug)) {
      setSelectedSlug('');
    }
  }, [availableToAdd, selectedSlug]);

  const addSelected = () => {
    if (selectedSlug === '') return;
    if (items.some((item) => item.slug === selectedSlug)) return;
    onChange([...items, { slug: selectedSlug }]);
    setSelectedSlug('');
  };

  return (
    <section aria-labelledby={`${id}-title`} className="grid gap-4">
      <div>
        <h2 id={`${id}-title`} className="font-[family-name:var(--font-serif)] text-2xl text-ink">
          {title}
        </h2>
        <p className="mt-2 text-sm text-ink/75">{description}</p>
      </div>

      <div className="grid gap-3 rounded-card border border-surface-alt bg-white p-5 shadow-soft">
        <div className="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-picker`} className="text-sm font-medium text-ink">
              Agregar producto
            </label>
            <select
              id={`${id}-picker`}
              value={selectedSlug}
              onChange={(event) => setSelectedSlug(event.target.value)}
              className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
            >
              <option value="">Selecciona un producto…</option>
              {availableToAdd.map((product) => (
                <option key={product.slug} value={product.slug}>
                  {productLabel(product)}
                  {!product.published ? ' (borrador)' : ''}
                  {!product.available ? ' (agotado)' : ''}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={addSelected}
            disabled={selectedSlug === ''}
            className="rounded-small bg-primary px-4 py-2 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover disabled:opacity-60"
          >
            Agregar
          </button>
        </div>

        {items.length === 0 ? (
          <p className="rounded-small bg-surface-alt/40 px-3 py-3 text-sm text-ink/75">
            No hay productos en esta lista. Agrega uno para mostrarlo en la Home.
          </p>
        ) : (
          <ul className="grid gap-3" aria-label={`Productos en ${title}`}>
            {items.map((item, index) => {
              const product = productsBySlug.get(item.slug);
              return (
                <li
                  key={item.slug}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-small border border-surface-alt px-3 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">
                      {product?.name ?? item.slug}
                    </p>
                    <p className="truncate text-xs text-ink/70">
                      {product?.brandName ? `${product.brandName} · ` : ''}
                      <span className="font-mono">{item.slug}</span>
                    </p>
                    <div className="mt-1 flex flex-wrap gap-2 text-xs">
                      <span
                        className={`rounded-pill px-2 py-0.5 ${product?.published ? 'bg-accent/15 text-accent-strong' : 'bg-surface-alt text-ink/75'}`}
                      >
                        {product?.published ? 'Publicado' : 'Borrador / no encontrado'}
                      </span>
                      {product ? (
                        <span
                          className={`rounded-pill px-2 py-0.5 ${product.available ? 'bg-surface-alt text-ink/80' : 'bg-surface-alt text-ink/65'}`}
                        >
                          {product.available ? 'Disponible' : 'Agotado'}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-label={`Subir ${product?.name ?? item.slug}`}
                      disabled={index === 0}
                      onClick={() => onChange(moveItem(items, index, -1))}
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt disabled:opacity-50"
                    >
                      Subir
                    </button>
                    <button
                      type="button"
                      aria-label={`Bajar ${product?.name ?? item.slug}`}
                      disabled={index === items.length - 1}
                      onClick={() => onChange(moveItem(items, index, 1))}
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt disabled:opacity-50"
                    >
                      Bajar
                    </button>
                    <button
                      type="button"
                      aria-label={`Quitar ${product?.name ?? item.slug}`}
                      onClick={() => onChange(items.filter((_, current) => current !== index))}
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                    >
                      Quitar
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

export function HomeSelections() {
  const [state, setState] = useState<SelectionState>(EMPTY_STATE);
  const [products, setProducts] = useState<HomeSelectionProductDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/v1/home/selections');
      const payload = await parseApiResponse<HomeSelectionsResponse>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudieron cargar las selecciones.'));
        return;
      }
      setState({
        masVendidos: payload.data.selections.masVendidos,
        masReferenciados: payload.data.selections.masReferenciados,
        showPricesInHome: payload.data.showPricesInHome,
      });
      setProducts(payload.data.products);
    } catch {
      setError('No se pudieron cargar las selecciones.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const response = await fetch(
        '/api/v1/home/selections',
        jsonAdminRequest('PUT', {
          masVendidos: state.masVendidos,
          masReferenciados: state.masReferenciados,
          showPricesInHome: state.showPricesInHome,
        }),
      );
      const payload = await parseApiResponse<HomeSelectionsResponse>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudieron guardar las selecciones.'));
        return;
      }
      setState({
        masVendidos: payload.data.selections.masVendidos,
        masReferenciados: payload.data.selections.masReferenciados,
        showPricesInHome: payload.data.showPricesInHome,
      });
      setProducts(payload.data.products);
      setStatus('Selecciones guardadas. La Home se actualiza al recargar.');
    } catch {
      setError('No se pudieron guardar las selecciones.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-ink/75">Cargando selecciones…</p>;
  }

  return (
    <div className="grid gap-8 rounded-card border border-surface-alt bg-white p-6 shadow-soft">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-[family-name:var(--font-serif)] text-2xl text-ink">
            Productos destacados en la Home
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-ink/75">
            Elige qué productos aparecen en la Home. Solo los productos <strong>publicados</strong> se muestran al público.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="rounded-pill bg-primary px-6 py-3 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover disabled:opacity-60"
        >
          {saving ? 'Guardando…' : 'Guardar selecciones'}
        </button>
      </div>

      <div aria-live="polite" className="sr-only">
        {status ?? ''}
      </div>
      {error !== null ? (
        <p role="alert" className="rounded-small bg-surface-alt px-3 py-2 text-sm text-ink">
          {error}
        </p>
      ) : null}
      {status !== null ? (
        <p className="rounded-small bg-accent/10 px-3 py-2 text-sm text-ink">{status}</p>
      ) : null}

      <label className="flex items-start gap-3 text-sm text-ink">
        <input
          type="checkbox"
          checked={state.showPricesInHome}
          onChange={(event) =>
            setState((current) => ({ ...current, showPricesInHome: event.target.checked }))
          }
          className="mt-0.5 h-4 w-4 rounded-[0.2rem] border-surface-alt text-primary"
        />
        <span>
          <span className="font-medium">Mostrar precios en la Home</span>
          <span className="block text-ink/70">
            Cuando está activo, las tarjetas de la Home muestran precio y portada de galería.
          </span>
        </span>
      </label>

      <SelectionEditor
        id="masVendidos"
        title="Más vendidos"
        description="Estos productos aparecen en la sección “Más vendidos” de la Home, en este orden."
        items={state.masVendidos}
        products={products}
        onChange={(masVendidos) => setState((current) => ({ ...current, masVendidos }))}
      />

      <SelectionEditor
        id="masReferenciados"
        title="Más referenciados"
        description="Estos productos aparecen en la sección “Más referenciados” de la Home, en este orden."
        items={state.masReferenciados}
        products={products}
        onChange={(masReferenciados) => setState((current) => ({ ...current, masReferenciados }))}
      />
    </div>
  );
}
