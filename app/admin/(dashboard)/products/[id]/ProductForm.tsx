'use client';

import Image from 'next/image';
import { useEffect, useState, type FormEvent } from 'react';

import {
  SKIN_TYPE_VALUES,
  USAGE_TYPE_VALUES,
  apiErrorMessage,
  formatBytes,
  jsonAdminRequest,
  mediaLabel,
  parseApiResponse,
  type GalleryItemDto,
  type MediaItem,
  type MediaListResponse,
  type ProductDto,
  type ProductGalleryResponse,
  type ProductLineDto,
  type ProductLineListResponse,
  type ProductLineRefDto,
} from '@/lib/admin-api';
import {
  addGalleryItem,
  buildGalleryPayload,
  buildProductPatchBody,
  galleryMediaIdSet,
  moveGalleryItem,
  productFormStateFromDto,
  removeGalleryItem,
  updateGalleryAlt,
  validateProductForm,
  type ProductFormState,
} from '@/lib/product-form';
import { SKIN_TYPE_LABELS, USAGE_TYPE_LABELS } from '@/lib/product-labels';
import { formatPriceCents } from '@/lib/price-format';

const inputClass = 'rounded-small border border-surface-alt bg-white px-3 py-2 text-ink';
const labelClass = 'text-sm font-medium text-ink';

export function ProductForm({ id }: { id: string }) {
  const [form, setForm] = useState<ProductFormState | null>(null);
  const [gallery, setGallery] = useState<GalleryItemDto[]>([]);
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [lines, setLines] = useState<ProductLineDto[]>([]);
  const [currentLine, setCurrentLine] = useState<ProductLineRefDto | null>(null);
  const [serverPublished, setServerPublished] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [addMediaId, setAddMediaId] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      try {
        const [productResponse, mediaResponse, linesResponse] = await Promise.all([
          fetch(`/api/v1/products/${id}`, { signal: controller.signal }),
          fetch('/api/v1/media?limit=100', { signal: controller.signal }),
          fetch('/api/v1/lines?status=active&limit=100', { signal: controller.signal }),
        ]);
        const productPayload = await parseApiResponse<ProductDto>(productResponse);
        const mediaPayload = await parseApiResponse<MediaListResponse>(mediaResponse);
        const linesPayload = await parseApiResponse<ProductLineListResponse>(linesResponse);
        const failed = !productPayload.ok
          ? productPayload
          : !mediaPayload.ok
            ? mediaPayload
            : !linesPayload.ok
              ? linesPayload
              : null;
        if (failed !== null) {
          setError(apiErrorMessage(failed, 'No se pudo cargar el producto.'));
          return;
        }
        if (!productPayload.ok || !mediaPayload.ok || !linesPayload.ok) return;
        setForm({
          ...productFormStateFromDto(productPayload.data),
          // The form always manages `lineId`; `null` means "Sin línea".
          lineId: productPayload.data.lineId ?? null,
        });
        setGallery(productPayload.data.gallery);
        setServerPublished(productPayload.data.published);
        setMediaItems(mediaPayload.data.items);
        setLines(linesPayload.data.items);
        setCurrentLine(productPayload.data.line ?? null);
      } catch {
        if (!controller.signal.aborted) setError('No se pudo cargar el producto.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [id]);

  const updateField = <K extends keyof ProductFormState>(field: K, value: ProductFormState[K]) => {
    setForm((current) => {
      if (current === null) return current;
      // A line belongs to the product's brand: if the operator edits the brand
      // text to another brand, clear the line so the save cannot fail with
      // `LINE_BRAND_MISMATCH`.
      if (field === 'brand' && typeof value === 'string') {
        const resolved = current.brandName?.trim() ?? '';
        if (resolved.length > 0 && value.trim() !== resolved) {
          return { ...current, brand: value, lineId: null };
        }
      }
      return { ...current, [field]: value };
    });
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (form === null) return;
    const validationError = validateProductForm(form);
    if (validationError !== null) {
      setError(validationError);
      return;
    }
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      // The slug is immutable once published; omit it so a disabled field can
      // never trigger `SLUG_IMMUTABLE`.
      const patch = buildProductPatchBody(form, { includeSlug: !serverPublished });
      const response = await fetch(
        `/api/v1/products/${id}`,
        jsonAdminRequest('PATCH', patch),
      );
      const payload = await parseApiResponse<ProductDto>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudo guardar el producto.'));
        return;
      }
      const galleryResponse = await fetch(
        `/api/v1/products/${id}/gallery`,
        jsonAdminRequest('PUT', buildGalleryPayload(gallery)),
      );
      const galleryPayload = await parseApiResponse<ProductGalleryResponse>(galleryResponse);
      if (!galleryPayload.ok) {
        setError(apiErrorMessage(galleryPayload, 'No se pudo guardar la galería.'));
        return;
      }
      setForm(productFormStateFromDto(payload.data));
      setGallery(galleryPayload.data.gallery);
      setServerPublished(payload.data.published);
      setStatusMessage('Cambios guardados correctamente.');
    } catch {
      setError('No se pudo guardar el producto.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-ink/75">Cargando producto…</p>;
  }

  if (form === null) {
    return (
      <div role="alert" className="rounded-card border border-surface-alt bg-white p-6 shadow-soft">
        <h1 className="font-[family-name:var(--font-serif)] text-2xl text-ink">
          Editar producto
        </h1>
        <p className="mt-3 text-sm text-ink">{error ?? 'No se pudo cargar el producto.'}</p>
      </div>
    );
  }

  const usedMediaIds = galleryMediaIdSet(gallery);
  const availableMedia = mediaItems.filter((item) => !usedMediaIds.has(item.id));
  const selectedMedia = mediaItems.find((item) => item.id === addMediaId) ?? null;
  const resolvedBrandName = form.brandName?.trim() ?? '';
  const pendingBrand = form.brand.trim();
  const brandHint =
    resolvedBrandName.length === 0
      ? 'Se creará la marca al guardar.'
      : pendingBrand === resolvedBrandName
        ? `Marca resuelta: ${resolvedBrandName}`
        : `Se resolverá la marca «${pendingBrand}» al guardar.`;
  const formattedPriceCents =
    form.priceCents !== undefined && form.priceCents.trim().length > 0
      ? // BigInt, never Number: prices above 2^53 cents would lose precision.
        formatPriceCents(BigInt(form.priceCents), form.currency)
      : null;
  // DD-PROD-LINE-01 §4.6: only active lines of the product's brand can be
  // assigned; a product without a resolved brand cannot hold a line (DB CHECK).
  const linesForBrand =
    form.brandId === null || form.brandId === undefined
      ? []
      : lines.filter((line) => line.brandId === form.brandId);
  const selectedLineId = form.lineId ?? null;
  const selectedLineInOptions = linesForBrand.some((line) => line.id === selectedLineId);
  const lineHint =
    form.brandId === null || form.brandId === undefined
      ? 'Guarda primero la marca del producto para poder asignar una línea.'
      : 'Solo se muestran las líneas activas de la marca del producto.';

  return (
    <form
      aria-labelledby="product-form-title"
      onSubmit={save}
      className="grid gap-8"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            id="product-form-title"
            className="font-[family-name:var(--font-serif)] text-3xl text-ink"
          >
            Editar producto
          </h1>
          <div aria-hidden="true" className="mt-3 h-px w-14 bg-accent" />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="rounded-pill bg-primary px-6 py-3 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover disabled:opacity-60"
        >
          {saving ? 'Guardando…' : 'Guardar cambios'}
        </button>
      </div>

      <div aria-live="polite" className="sr-only">
        {statusMessage ?? ''}
      </div>
      {error !== null ? (
        <p
          role="alert"
          aria-live="assertive"
          className="rounded-small bg-surface-alt px-3 py-2 text-sm text-ink"
        >
          {error}
        </p>
      ) : null}

      <section aria-labelledby="product-texts-title" className="grid gap-4">
        <h2
          id="product-texts-title"
          className="font-[family-name:var(--font-serif)] text-2xl text-ink"
        >
          Textos
        </h2>
        <div className="grid gap-4 rounded-card border border-surface-alt bg-white p-5 shadow-soft md:grid-cols-2">
          <div className="grid gap-1.5">
            <label htmlFor="product-name" className={labelClass}>
              Nombre
            </label>
            <input
              id="product-name"
              type="text"
              required
              maxLength={200}
              value={form.name}
              onChange={(event) => updateField('name', event.target.value)}
              className={inputClass}
            />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="product-brand" className={labelClass}>
              Marca
            </label>
            <input
              id="product-brand"
              type="text"
              required
              maxLength={120}
              value={form.brand}
              onChange={(event) => updateField('brand', event.target.value)}
              aria-describedby="product-brand-hint"
              className={inputClass}
            />
            <p id="product-brand-hint" className="text-xs text-ink/70">
              {brandHint}
            </p>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="product-slug" className={labelClass}>
              Slug
            </label>
            <input
              id="product-slug"
              type="text"
              maxLength={180}
              value={form.slug}
              disabled={serverPublished}
              onChange={(event) => updateField('slug', event.target.value)}
              aria-describedby="product-slug-hint"
              className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-60`}
            />
            <p id="product-slug-hint" className="text-xs text-ink/70">
              {serverPublished
                ? 'El slug de un producto publicado no puede cambiar.'
                : 'Solo se puede cambiar mientras el producto esté en borrador.'}
            </p>
          </div>
          <div className="grid gap-1.5 md:col-span-2">
            <label htmlFor="lineId" className={labelClass}>
              Línea
            </label>
            <select
              id="lineId"
              value={selectedLineId ?? ''}
              disabled={linesForBrand.length === 0 && selectedLineId === null}
              onChange={(event) =>
                updateField('lineId', event.target.value === '' ? null : event.target.value)
              }
              aria-describedby="lineId-hint"
              className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-60`}
            >
              <option value="">Sin línea</option>
              {linesForBrand.map((line) => (
                <option key={line.id} value={line.id}>
                  {line.name}
                </option>
              ))}
              {selectedLineId !== null && !selectedLineInOptions ? (
                <option value={selectedLineId}>
                  {currentLine !== null ? `${currentLine.name} (sin cambios)` : 'Línea asignada (sin cambios)'}
                </option>
              ) : null}
            </select>
            <p id="lineId-hint" className="text-xs text-ink/70">
              {lineHint}
            </p>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="product-short-description" className={labelClass}>
              Descripción corta
            </label>
            <input
              id="product-short-description"
              type="text"
              maxLength={400}
              value={form.shortDescription}
              onChange={(event) => updateField('shortDescription', event.target.value)}
              className={inputClass}
            />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="product-price" className={labelClass}>
              Precio (texto)
            </label>
            <input
              id="product-price"
              type="text"
              maxLength={60}
              value={form.priceLabel}
              onChange={(event) => updateField('priceLabel', event.target.value)}
              placeholder="$ 45.000"
              className={inputClass}
            />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="product-price-cents" className={labelClass}>
              Precio (centavos)
            </label>
            <input
              id="product-price-cents"
              type="text"
              readOnly
              value={form.priceCents ?? ''}
              aria-describedby="product-price-cents-hint"
              className={`${inputClass} cursor-not-allowed bg-surface-alt/40`}
            />
            <p id="product-price-cents-hint" className="text-xs text-ink/70">
              {formattedPriceCents === null
                ? 'El servidor deriva este valor del precio en texto.'
                : `${formattedPriceCents} · derivado del precio en texto`}
            </p>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="product-seo-title" className={labelClass}>
              SEO título
            </label>
            <input
              id="product-seo-title"
              type="text"
              maxLength={200}
              value={form.seoTitle}
              onChange={(event) => updateField('seoTitle', event.target.value)}
              className={inputClass}
            />
          </div>
          <div className="grid gap-1.5 md:col-span-2">
            <label htmlFor="product-seo-description" className={labelClass}>
              SEO descripción
            </label>
            <textarea
              id="product-seo-description"
              maxLength={400}
              rows={2}
              value={form.seoDescription}
              onChange={(event) => updateField('seoDescription', event.target.value)}
              className={inputClass}
            />
          </div>
          <div className="grid gap-1.5 md:col-span-2">
            <label htmlFor="product-description" className={labelClass}>
              Descripción
            </label>
            <textarea
              id="product-description"
              maxLength={20000}
              rows={4}
              value={form.description}
              onChange={(event) => updateField('description', event.target.value)}
              className={inputClass}
            />
          </div>
          <div className="grid gap-1.5 md:col-span-2">
            <label htmlFor="product-instructions" className={labelClass}>
              Indicaciones de uso
            </label>
            <textarea
              id="product-instructions"
              maxLength={20000}
              rows={3}
              value={form.instructions}
              onChange={(event) => updateField('instructions', event.target.value)}
              className={inputClass}
            />
          </div>
          <div className="grid gap-1.5 md:col-span-2">
            <label htmlFor="product-precautions" className={labelClass}>
              Precauciones
            </label>
            <textarea
              id="product-precautions"
              maxLength={20000}
              rows={3}
              value={form.precautions}
              onChange={(event) => updateField('precautions', event.target.value)}
              className={inputClass}
            />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="product-size" className={labelClass}>
              Presentación
            </label>
            <input
              id="product-size"
              type="text"
              maxLength={40}
              value={form.size}
              onChange={(event) => updateField('size', event.target.value)}
              aria-describedby="product-size-hint"
              placeholder="400 ml"
              className={inputClass}
            />
            <p id="product-size-hint" className="text-xs text-ink/70">
              Alimenta la presentación de la variante por defecto.
            </p>
          </div>
          <div className="grid gap-1.5 md:col-span-2">
            <span className={labelClass}>Beneficios (máximo 5)</span>
            <div className="grid gap-2">
              {form.benefits.map((benefit, index) => (
                <div key={`benefit-${index}`} className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={140}
                    value={benefit}
                    aria-label={`Beneficio ${index + 1}`}
                    onChange={(event) =>
                      updateField(
                        'benefits',
                        form.benefits.map((current, position) =>
                          position === index ? event.target.value : current,
                        ),
                      )
                    }
                    className={`${inputClass} flex-1`}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateField(
                        'benefits',
                        form.benefits.filter((_, position) => position !== index),
                      )
                    }
                    className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                  >
                    Quitar
                  </button>
                </div>
              ))}
              <button
                type="button"
                disabled={form.benefits.length >= 5}
                onClick={() => updateField('benefits', [...form.benefits, ''])}
                className="justify-self-start rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt disabled:opacity-50"
              >
                Añadir beneficio
              </button>
            </div>
          </div>
          <fieldset className="grid gap-2 md:col-span-2">
            <legend className={labelClass}>Tipo de piel</legend>
            <div className="flex flex-wrap gap-4">
              {SKIN_TYPE_VALUES.map((value) => (
                <label key={value} className="flex items-center gap-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    checked={form.skinTypes.includes(value)}
                    onChange={(event) =>
                      updateField(
                        'skinTypes',
                        event.target.checked
                          ? [...form.skinTypes, value]
                          : form.skinTypes.filter((current) => current !== value),
                      )
                    }
                    className="h-4 w-4 rounded-[0.2rem] border-surface-alt"
                  />
                  {SKIN_TYPE_LABELS[value]}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="grid gap-2 md:col-span-2">
            <legend className={labelClass}>Uso</legend>
            <div className="flex flex-wrap gap-4">
              {USAGE_TYPE_VALUES.map((value) => (
                <label key={value} className="flex items-center gap-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    checked={form.usageTypes.includes(value)}
                    onChange={(event) =>
                      updateField(
                        'usageTypes',
                        event.target.checked
                          ? [...form.usageTypes, value]
                          : form.usageTypes.filter((current) => current !== value),
                      )
                    }
                    className="h-4 w-4 rounded-[0.2rem] border-surface-alt"
                  />
                  {USAGE_TYPE_LABELS[value]}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-1.5 md:col-span-2">
            <label htmlFor="product-ingredients" className={labelClass}>
              Ingredientes
            </label>
            <textarea
              id="product-ingredients"
              maxLength={20000}
              rows={3}
              value={form.ingredients}
              onChange={(event) => updateField('ingredients', event.target.value)}
              className={inputClass}
            />
          </div>
          <div className="flex flex-wrap gap-6 md:col-span-2">
            <label className="flex items-center gap-2 text-sm font-medium text-ink">
              <input
                id="product-available"
                type="checkbox"
                checked={form.available}
                onChange={(event) => updateField('available', event.target.checked)}
                className="h-4 w-4 rounded-small border-surface-alt"
              />
              Disponible
            </label>
            <label className="flex items-center gap-2 text-sm font-medium text-ink">
              <input
                id="product-published"
                type="checkbox"
                checked={form.published}
                onChange={(event) => updateField('published', event.target.checked)}
                className="h-4 w-4 rounded-small border-surface-alt"
              />
              Publicado
            </label>
          </div>
        </div>
      </section>

      <section aria-labelledby="product-gallery-title" className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2
            id="product-gallery-title"
            className="font-[family-name:var(--font-serif)] text-2xl text-ink"
          >
            Galería
          </h2>
          <p className="text-sm text-ink/75">
            El orden de las imágenes define la posición (1 en adelante).
          </p>
        </div>

        <div className="grid gap-3 rounded-card border border-surface-alt bg-white p-5 shadow-soft sm:grid-cols-[1fr_auto]">
          <div className="grid gap-1.5">
            <label htmlFor="gallery-add-media" className={labelClass}>
              Añadir imagen de la librería
            </label>
            <select
              id="gallery-add-media"
              value={addMediaId}
              onChange={(event) => setAddMediaId(event.target.value)}
              className={inputClass}
            >
              <option value="">Selecciona una imagen</option>
              {availableMedia.map((item) => (
                <option key={item.id} value={item.id}>
                  {mediaLabel(item)} · {item.width}×{item.height}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1.5">
            <span className="text-sm font-medium text-ink">Acción</span>
            <button
              type="button"
              disabled={selectedMedia === null}
              onClick={() => {
                if (selectedMedia === null) return;
                setGallery((current) => addGalleryItem(current, selectedMedia));
                setAddMediaId('');
              }}
              className="rounded-pill bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover disabled:opacity-60"
            >
              Añadir imagen
            </button>
          </div>
        </div>

        {gallery.length === 0 ? (
          <p className="rounded-card border border-surface-alt bg-white p-5 text-sm text-ink/75 shadow-soft">
            No hay imágenes en la galería. Añade una desde la librería de medios.
          </p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {gallery.map((item, index) => (
              <li
                key={item.mediaId}
                className="rounded-card border border-surface-alt bg-white p-4 shadow-soft"
              >
                <div className="relative aspect-square w-full overflow-hidden rounded-small bg-surface-alt">
                  <Image
                    src={item.url}
                    alt=""
                    fill
                    sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                    className="object-cover"
                  />
                </div>
                <p className="mt-3 text-xs text-ink/70">
                  Posición {index + 1} · {item.width}×{item.height} · {formatBytes(item.bytes)}
                </p>
                <div className="mt-3 grid gap-1.5">
                  <label htmlFor={`gallery-alt-${item.mediaId}`} className={labelClass}>
                    Alt de la imagen {index + 1}
                  </label>
                  <input
                    id={`gallery-alt-${item.mediaId}`}
                    type="text"
                    maxLength={255}
                    value={item.alt ?? ''}
                    onChange={(event) =>
                      setGallery((current) =>
                        updateGalleryAlt(current, item.mediaId, event.target.value),
                      )
                    }
                    placeholder="Descripción accesible (opcional)"
                    className={`${inputClass} text-sm`}
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    aria-label={`Subir imagen ${index + 1}`}
                    disabled={index === 0}
                    onClick={() =>
                      setGallery((current) => moveGalleryItem(current, index, -1))
                    }
                    className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt disabled:opacity-50"
                  >
                    Subir
                  </button>
                  <button
                    type="button"
                    aria-label={`Bajar imagen ${index + 1}`}
                    disabled={index === gallery.length - 1}
                    onClick={() =>
                      setGallery((current) => moveGalleryItem(current, index, 1))
                    }
                    className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt disabled:opacity-50"
                  >
                    Bajar
                  </button>
                  <button
                    type="button"
                    aria-label={`Quitar imagen ${index + 1}`}
                    onClick={() =>
                      setGallery((current) => removeGalleryItem(current, item.mediaId))
                    }
                    className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                  >
                    Quitar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </form>
  );
}
