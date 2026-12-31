'use client';

import Image from 'next/image';
import { useEffect, useState, type FormEvent } from 'react';

import {
  apiErrorMessage,
  jsonAdminRequest,
  mediaLabel,
  parseApiResponse,
  type MediaItem,
  type MediaListResponse,
  type ProductLineDto,
  type ProductLineMutationBody,
} from '@/lib/admin-api';

type BrandOption = { id: string; name: string; slug: string; isActive: boolean };
import {
  buildLineMutationBody,
  emptyLineFormState,
  lineFormStateFromDto,
  validateLineForm,
  type LineFormMode,
  type LineFormState,
} from './line-form-state';

const inputClass = 'rounded-small border border-surface-alt bg-white px-3 py-2 text-ink';
const labelClass = 'text-sm font-medium text-ink';

type LineFormProps = {
  /** `null` creates a new line; a DTO edits that line. */
  line: ProductLineDto | null;
  onSaved: (line: ProductLineDto) => void;
  onCancel: () => void;
};

/** Line-specific copy for a shared API error code (lines are not products). */
function mutationErrorMessage(payload: unknown, fallback: string): string {
  if (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { error?: { code?: unknown } }).error?.code === 'SLUG_IMMUTABLE'
  ) {
    return 'El slug de una línea con productos publicados no puede cambiar.';
  }
  return apiErrorMessage(payload, fallback);
}

export function LineForm({ line, onSaved, onCancel }: LineFormProps) {
  const mode: LineFormMode = line === null ? 'create' : 'edit';
  const [form, setForm] = useState<LineFormState>(() =>
    line === null ? emptyLineFormState() : lineFormStateFromDto(line),
  );
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [brands, setBrands] = useState<BrandOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    setForm(line === null ? emptyLineFormState() : lineFormStateFromDto(line));
    setError(null);
    setStatusMessage(null);
  }, [line]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/media?limit=100', { signal: controller.signal })
      .then((response) => parseApiResponse<MediaListResponse>(response))
      .then((payload) => {
        if (controller.signal.aborted) return;
        if (payload.ok) {
          setMediaItems(payload.data.items);
        } else {
          setError(apiErrorMessage(payload, 'No se pudieron cargar los medios.'));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('No se pudieron cargar los medios.');
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (mode !== 'create') return;
    const controller = new AbortController();
    fetch('/api/v1/brands', { signal: controller.signal })
      .then((response) => parseApiResponse<{ items: BrandOption[] }>(response))
      .then((payload) => {
        if (controller.signal.aborted) return;
        if (!payload.ok) return;
        const items = payload.data.items;
        setBrands(items);
        setForm((current) => {
          if (current.brandId.trim().length > 0) return current;
          const active = items.filter((brand) => brand.isActive);
          const preferred = active.length === 1 ? active[0] : items.length === 1 ? items[0] : null;
          return preferred ? { ...current, brandId: preferred.id } : current;
        });
      })
      .catch(() => {
        // Brand list is a convenience for the selector; creation still validates on server.
      });
    return () => controller.abort();
  }, [mode]);

  const updateField = <K extends keyof LineFormState>(field: K, value: LineFormState[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationError = validateLineForm(form, mode);
    if (validationError !== null) {
      setError(validationError);
      return;
    }
    const body: ProductLineMutationBody = buildLineMutationBody(form, mode, line);
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      const url = line === null ? '/api/v1/lines' : `/api/v1/lines/${line.id}`;
      const response = await fetch(
        url,
        jsonAdminRequest(line === null ? 'POST' : 'PATCH', body),
      );
      const payload = await parseApiResponse<ProductLineDto>(response);
      if (!payload.ok) {
        setError(
          mutationErrorMessage(
            payload,
            line === null ? 'No se pudo crear la línea.' : 'No se pudo guardar la línea.',
          ),
        );
        return;
      }
      setStatusMessage(line === null ? 'Línea creada correctamente.' : 'Línea guardada correctamente.');
      onSaved(payload.data);
    } catch {
      setError(line === null ? 'No se pudo crear la línea.' : 'No se pudo guardar la línea.');
    } finally {
      setSaving(false);
    }
  };

  const selectedMedia = mediaItems.find((item) => item.id === form.bannerMediaId) ?? null;
  const previewUrl =
    selectedMedia?.url ??
    (line !== null && line.banner !== null && line.banner.mediaId === form.bannerMediaId
      ? line.banner.url
      : null);
  const selectedMobileMedia = mediaItems.find((item) => item.id === form.mobileBannerMediaId) ?? null;
  const mobilePreviewUrl =
    selectedMobileMedia?.url ??
    (line !== null && line.mobileBanner !== null && line.mobileBanner.mediaId === form.mobileBannerMediaId
      ? line.mobileBanner.url
      : null);
  const previewAlt = form.bannerAlt.trim() || form.name.trim() || 'Banner de la línea';

  return (
    <form
      onSubmit={save}
      aria-labelledby="line-form-title"
      className="grid gap-4 rounded-card border border-surface-alt bg-white p-5 shadow-soft"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="line-form-title"
          className="font-[family-name:var(--font-serif)] text-xl text-ink"
        >
          {line === null ? 'Nueva línea' : `Editar línea: ${line.name}`}
        </h2>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
        >
          Cancelar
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

      <div className="grid gap-4 md:grid-cols-2">
        <div className="grid gap-1.5">
          <label htmlFor="line-name" className={labelClass}>
            Nombre
          </label>
          <input
            id="line-name"
            type="text"
            required
            maxLength={140}
            value={form.name}
            onChange={(event) => updateField('name', event.target.value)}
            className={inputClass}
          />
        </div>
        <div className="grid gap-1.5">
          <label htmlFor="line-slug" className={labelClass}>
            Slug
          </label>
          <input
            id="line-slug"
            type="text"
            required={mode === 'edit'}
            maxLength={140}
            value={form.slug}
            onChange={(event) => updateField('slug', event.target.value)}
            aria-describedby="line-slug-hint"
            placeholder="cremas"
            className={inputClass}
          />
          <p id="line-slug-hint" className="text-xs text-ink/70">
            {mode === 'create'
              ? 'Letras minúsculas, números y guiones. Si se deja vacío se genera a partir del nombre.'
              : 'El slug de una línea con productos publicados no puede cambiar.'}
          </p>
        </div>
        <div className="grid gap-1.5 md:col-span-2">
          <label htmlFor="line-description" className={labelClass}>
            Descripción
          </label>
          <textarea
            id="line-description"
            maxLength={20000}
            rows={3}
            value={form.description}
            onChange={(event) => updateField('description', event.target.value)}
            className={inputClass}
          />
        </div>
      </div>

      <fieldset className="grid gap-3 rounded-small border border-surface-alt p-4">
        <legend className="px-1 text-sm font-semibold text-ink">Banner</legend>
        <div className="grid gap-4 md:grid-cols-[1fr_220px]">
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <label htmlFor="line-banner-media" className={labelClass}>
                Imagen desktop
              </label>
              <select
                id="line-banner-media"
                value={form.bannerMediaId ?? ''}
                onChange={(event) =>
                  updateField('bannerMediaId', event.target.value === '' ? null : event.target.value)
                }
                className={inputClass}
              >
                <option value="">Sin banner</option>
                {mediaItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {mediaLabel(item)} · {item.width}×{item.height}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="line-mobile-banner-media" className={labelClass}>
                Imagen móvil (opcional)
              </label>
              <select
                id="line-mobile-banner-media"
                value={form.mobileBannerMediaId ?? ''}
                onChange={(event) =>
                  updateField('mobileBannerMediaId', event.target.value === '' ? null : event.target.value)
                }
                aria-describedby="line-mobile-banner-hint"
                className={inputClass}
              >
                <option value="">Usar la imagen desktop</option>
                {mediaItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {mediaLabel(item)} · {item.width}×{item.height}
                  </option>
                ))}
              </select>
              <p id="line-mobile-banner-hint" className="text-xs text-ink/70">
                Versión responsive del banner. Si no eliges una, se mostrará la imagen desktop en móvil.
              </p>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="line-banner-alt" className={labelClass}>
                Texto alternativo del banner
              </label>
              <input
                id="line-banner-alt"
                type="text"
                maxLength={255}
                value={form.bannerAlt}
                onChange={(event) => updateField('bannerAlt', event.target.value)}
                aria-describedby="line-banner-alt-hint"
                placeholder="Descripción accesible (opcional)"
                className={inputClass}
              />
              <p id="line-banner-alt-hint" className="text-xs text-ink/70">
                Si se deja vacío se usa el nombre de la línea.
              </p>
            </div>
          </div>
          <div className="grid gap-2">
            <span className={labelClass}>Vista previa desktop</span>
            {previewUrl !== null ? (
              <div className="relative h-28 w-full overflow-hidden rounded-small bg-surface-alt">
                <Image
                  src={previewUrl}
                  alt={previewAlt}
                  fill
                  sizes="220px"
                  className="object-cover"
                />
              </div>
            ) : (
              <p className="flex h-28 items-center justify-center rounded-small bg-surface-alt px-3 text-center text-xs text-ink/70">
                Selecciona una imagen de la librería.
              </p>
            )}
            <span className={labelClass}>Vista previa móvil</span>
            {mobilePreviewUrl !== null ? (
              <div className="relative h-28 w-full overflow-hidden rounded-small bg-surface-alt">
                <Image
                  src={mobilePreviewUrl}
                  alt={previewAlt}
                  fill
                  sizes="220px"
                  className="object-cover"
                />
              </div>
            ) : (
              <p className="flex h-28 items-center justify-center rounded-small bg-surface-alt px-3 text-center text-xs text-ink/70">
                Sin imagen móvil (se usará la de desktop).
              </p>
            )}
          </div>
        </div>
      </fieldset>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="grid gap-1.5">
          <label htmlFor="line-position" className={labelClass}>
            Posición
          </label>
          <input
            id="line-position"
            type="number"
            required
            min={0}
            max={2_147_483_647}
            step={1}
            value={form.position}
            onChange={(event) => updateField('position', event.target.value)}
            className={inputClass}
          />
        </div>
        <div className="grid gap-1.5 md:col-span-2 md:content-end">
          <label className="flex items-center gap-2 text-sm font-medium text-ink">
            <input
              id="line-is-active"
              type="checkbox"
              checked={form.isActive}
              onChange={(event) => updateField('isActive', event.target.checked)}
              className="h-4 w-4 rounded-[0.2rem] border-surface-alt"
            />
            Línea activa
          </label>
          <p className="text-xs text-ink/70">
            Solo las líneas activas aparecen en los filtros y en el selector de productos.
          </p>
        </div>
        {mode === 'create' ? (
          <div className="grid gap-1.5 md:col-span-3">
            <label htmlFor="line-brand-id" className={labelClass}>
              Marca
            </label>
            <select
              id="line-brand-id"
              value={form.brandId}
              onChange={(event) => updateField('brandId', event.target.value)}
              aria-describedby="line-brand-id-hint"
              required
              className={inputClass}
            >
              <option value="">Selecciona una marca</option>
              {brands.map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.name}
                  {!brand.isActive ? ' (inactiva)' : ''}
                </option>
              ))}
            </select>
            <p id="line-brand-id-hint" className="text-xs text-ink/70">
              Selecciona la marca a la que pertenece la línea.
            </p>
          </div>
        ) : line !== null ? (
          <p className="text-xs text-ink/70 md:col-span-3">
            Marca de la línea: <span className="font-mono">{line.brandId}</span>
          </p>
        ) : null}
        <div className="grid gap-1.5 md:col-span-3">
          <label htmlFor="line-seo-title" className={labelClass}>
            SEO título
          </label>
          <input
            id="line-seo-title"
            type="text"
            maxLength={200}
            value={form.seoTitle}
            onChange={(event) => updateField('seoTitle', event.target.value)}
            className={inputClass}
          />
        </div>
        <div className="grid gap-1.5 md:col-span-3">
          <label htmlFor="line-seo-description" className={labelClass}>
            SEO descripción
          </label>
          <textarea
            id="line-seo-description"
            maxLength={400}
            rows={2}
            value={form.seoDescription}
            onChange={(event) => updateField('seoDescription', event.target.value)}
            className={inputClass}
          />
        </div>
      </div>

      <div>
        <button
          type="submit"
          disabled={saving}
          className="rounded-pill bg-primary px-6 py-3 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover disabled:opacity-60"
        >
          {saving ? 'Guardando…' : line === null ? 'Crear línea' : 'Guardar cambios'}
        </button>
      </div>
    </form>
  );
}
