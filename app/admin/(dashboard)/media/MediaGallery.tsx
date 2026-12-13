'use client';

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';

import {
  apiErrorMessage,
  formatBytes,
  jsonAdminRequest,
  mediaLabel,
  multipartAdminRequest,
  parseApiResponse,
  type MediaItem,
  type MediaListResponse,
} from '@/lib/admin-api';
import { MEDIA_SLOTS } from '@/lib/media-content';

const PAGE_LIMIT = 50;

type SlotFilter = 'ALL' | (typeof MEDIA_SLOTS)[number];

export function MediaGallery() {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [slotFilter, setSlotFilter] = useState<SlotFilter>('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const [uploadAlt, setUploadAlt] = useState('');
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editAlt, setEditAlt] = useState('');
  const [savingAlt, setSavingAlt] = useState(false);

  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadPage = useCallback(
    async (
      cursor: string | null,
      slot: SlotFilter,
      append: boolean,
      signal?: AbortSignal,
    ) => {
      const params = new URLSearchParams({ limit: String(PAGE_LIMIT) });
      if (slot !== 'ALL') params.set('slot', slot);
      if (cursor !== null) params.set('cursor', cursor);
      const response = await fetch(`/api/v1/media?${params.toString()}`, { signal });
      const payload = await parseApiResponse<MediaListResponse>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudieron cargar los medios.'));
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
    loadPage(null, slotFilter, false, controller.signal)
      .catch(() => undefined)
      .finally(() => {
        // A superseded request must not clear the loading state of the new one.
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [slotFilter, loadPage]);

  const visibleItems = search.trim().length > 0
    ? items.filter((item) =>
        `${item.alt ?? ''} ${item.mimeType} ${item.url}`.toLowerCase().includes(search.trim().toLowerCase()),
      )
    : items;

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) void uploadFiles(files);
  };

  const uploadFiles = async (files: File[]) => {
    setUploading(true);
    setError(null);
    setStatus(null);
    const alt = uploadAlt.trim();
    try {
      let uploaded = 0;
      for (const file of files) {
        const formData = new FormData();
        formData.set('file', file);
        const response = await fetch('/api/v1/media', multipartAdminRequest(formData));
        const payload = await parseApiResponse<MediaItem>(response);
        if (!payload.ok) {
          setError(apiErrorMessage(payload, 'No se pudo subir la imagen.'));
          return;
        }
        let item = payload.data;
        // The upload contract only stores `alt` together with a slot assignment
        // (F1 `parseUploadAssignment`); a library upload applies it through the
        // existing PATCH endpoint so the field is never silently dropped.
        if (alt.length > 0) {
          const patchResponse = await fetch(
            `/api/v1/media/${item.id}`,
            jsonAdminRequest('PATCH', { alt }),
          );
          const patchPayload = await parseApiResponse<MediaItem>(patchResponse);
          if (!patchPayload.ok) {
            // The upload succeeded but the alt did not: never report a
            // successful upload when the visible result is incomplete.
            setError(
              apiErrorMessage(patchPayload, 'No se pudo guardar el alt de la imagen subida.'),
            );
            return;
          }
          item = patchPayload.data;
        }
        uploaded += 1;
        setItems((current) => [item, ...current]);
      }
      setStatus(
        uploaded === 1 ? 'Imagen subida correctamente.' : `${uploaded} imágenes subidas.`,
      );
      setUploadAlt('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch {
      setError('No se pudo subir la imagen.');
    } finally {
      setUploading(false);
    }
  };

  const startEdit = (item: MediaItem) => {
    setEditingId(item.id);
    setEditAlt(item.alt ?? '');
    setError(null);
  };

  const saveEdit = async (id: string) => {
    setSavingAlt(true);
    try {
      const response = await fetch(
        `/api/v1/media/${id}`,
        jsonAdminRequest('PATCH', { alt: editAlt }),
      );
      const payload = await parseApiResponse<MediaItem>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudo guardar el alt.'));
        return;
      }
      setItems((current) => current.map((item) => (item.id === id ? payload.data : item)));
      setEditingId(null);
      setStatus('Alt guardado.');
    } catch {
      setError('No se pudo guardar el alt.');
    } finally {
      setSavingAlt(false);
    }
  };

  const removeItem = async (id: string) => {
    setDeleting(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/media/${id}`, jsonAdminRequest('DELETE', undefined));
      const payload = await parseApiResponse<{ id: string }>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudo eliminar el medio.'));
        return;
      }
      setItems((current) => current.filter((item) => item.id !== id));
      setConfirmingId(null);
      setStatus('Medio eliminado.');
    } catch {
      setError('No se pudo eliminar el medio.');
    } finally {
      setDeleting(false);
    }
  };

  const onSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
  };

  return (
    <section aria-labelledby="media-title" className="grid gap-6">
      <div>
        <h1 id="media-title" className="font-[family-name:var(--font-serif)] text-3xl text-ink">
          Medios
        </h1>
        <div aria-hidden="true" className="mt-3 h-px w-14 bg-accent" />
      </div>

      <div className="grid gap-4 rounded-card border border-surface-alt bg-white p-5 shadow-soft">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <div className="grid gap-1.5">
            <label htmlFor="upload-alt" className="text-sm font-medium text-ink">
              Alt de la imagen (opcional)
            </label>
            <input
              id="upload-alt"
              type="text"
              value={uploadAlt}
              maxLength={255}
              onChange={(event) => setUploadAlt(event.target.value)}
              placeholder="Descripción accesible"
              className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
            />
          </div>
          <div className="grid gap-1.5">
            <span id="upload-label" className="text-sm font-medium text-ink">
              Archivo
            </span>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="rounded-pill bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover disabled:opacity-60"
            >
              {uploading ? 'Subiendo…' : 'Elegir imagen'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              className="sr-only"
              aria-labelledby="upload-label"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                if (files.length > 0) void uploadFiles(files);
              }}
            />
          </div>
        </div>

        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`rounded-card border-2 border-dashed px-5 py-8 text-center text-sm transition-colors duration-200 ${
            dragging ? 'border-primary bg-surface-alt' : 'border-surface-alt bg-surface'
          }`}
        >
          <p className="text-ink">
            Arrastra una imagen aquí o usa el botón «Elegir imagen».
          </p>
          <p className="mt-1 text-ink/70">JPEG, PNG, WebP o AVIF · máximo 4 MiB.</p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_220px]">
        <form onSubmit={onSearchSubmit} role="search" className="grid gap-1.5">
          <label htmlFor="media-search" className="text-sm font-medium text-ink">
            Buscar
          </label>
          <input
            id="media-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar por alt, tipo o URL"
            className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
          />
        </form>
        <div className="grid gap-1.5">
          <label htmlFor="slot-filter" className="text-sm font-medium text-ink">
            Filtrar por slot
          </label>
          <select
            id="slot-filter"
            value={slotFilter}
            onChange={(event) => setSlotFilter(event.target.value as SlotFilter)}
            className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
          >
            <option value="ALL">Todos</option>
            {MEDIA_SLOTS.map((slot) => (
              <option key={slot} value={slot}>
                {slot}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div aria-live="polite" className="sr-only">
        {status ?? ''}
      </div>
      {error !== null ? (
        <p role="alert" className="rounded-small bg-surface-alt px-3 py-2 text-sm text-ink">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-ink/75">Cargando medios…</p>
      ) : visibleItems.length === 0 ? (
        <p className="rounded-card border border-surface-alt bg-white p-6 text-sm text-ink/75 shadow-soft">
          No hay medios para este filtro.
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleItems.map((item) => {
            const isEditing = editingId === item.id;
            const isConfirming = confirmingId === item.id;
            const label = mediaLabel(item);
            return (
              <li
                key={item.id}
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

                <div className="mt-3 grid gap-1">
                  <p className="text-sm font-medium text-ink">{label}</p>
                  <p className="text-xs text-ink/70">
                    {item.width}×{item.height} · {formatBytes(item.bytes)} · {item.mimeType}
                  </p>
                  {item.assignments.length > 0 ? (
                    <p className="text-xs text-ink/70">
                      Slots:{' '}
                      {item.assignments
                        .map((assignment) => `${assignment.slot} · posición ${assignment.position}`)
                        .join(' · ')}
                    </p>
                  ) : (
                    <p className="text-xs text-ink/70">Sin asignar</p>
                  )}
                </div>

                {isEditing ? (
                  <div className="mt-3 grid gap-2">
                    <label htmlFor={`alt-${item.id}`} className="sr-only">
                      {`Alt de ${label}`}
                    </label>
                    <input
                      id={`alt-${item.id}`}
                      type="text"
                      value={editAlt}
                      maxLength={255}
                      onChange={(event) => setEditAlt(event.target.value)}
                      className="rounded-small border border-surface-alt bg-white px-3 py-2 text-sm text-ink"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        aria-label={`Guardar alt de ${label}`}
                        disabled={savingAlt}
                        onClick={() => void saveEdit(item.id)}
                        className="rounded-small bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
                      >
                        {savingAlt ? 'Guardando…' : 'Guardar'}
                      </button>
                      <button
                        type="button"
                        aria-label={`Cancelar edición de ${label}`}
                        onClick={() => setEditingId(null)}
                        className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-label={`Editar alt de ${label}`}
                      onClick={() => startEdit(item)}
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                    >
                      Editar alt
                    </button>
                    {isConfirming ? (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          aria-label={`Confirmar eliminación de ${label}`}
                          disabled={deleting}
                          onClick={() => void removeItem(item.id)}
                          className="rounded-small bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
                        >
                          {deleting ? 'Eliminando…' : 'Confirmar'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Cancelar eliminación de ${label}`}
                          onClick={() => setConfirmingId(null)}
                          className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Eliminar ${label}`}
                        onClick={() => {
                          setConfirmingId(item.id);
                          setError(null);
                        }}
                        className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                      >
                        Eliminar
                      </button>
                    )}
                  </div>
                )}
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
              loadPage(nextCursor, slotFilter, true).finally(() => setLoadingMore(false));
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
