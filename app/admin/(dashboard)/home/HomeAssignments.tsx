'use client';

import { useEffect, useState } from 'react';

import {
  apiErrorMessage,
  jsonAdminRequest,
  mediaLabel,
  parseApiResponse,
  type HomeAssignment,
  type HomeAssignmentsResponse,
  type MediaItem,
  type MediaListResponse,
} from '@/lib/admin-api';
import { PROTOTYPE_HIGHLIGHTS } from '@/lib/prototype-highlights';
import {
  addBanner,
  addHero,
  buildAssignmentsPayload,
  buildHomeFormState,
  moveBanner,
  moveHero,
  removeBanner,
  removeHero,
  type HomeFormState,
} from '@/lib/admin-assignments';

// The six highlight slots are static facts; the selector shows the product name
// so the admin can tell them apart without opening each one.
const HIGHLIGHT_NAMES: ReadonlyMap<string, string> = new Map(
  PROTOTYPE_HIGHLIGHTS.map((highlight) => [highlight.slug, highlight.name]),
);

function MediaSelect({
  id,
  label,
  value,
  items,
  onChange,
}: {
  id: string;
  label: string;
  value: string | null;
  items: readonly MediaItem[];
  onChange: (mediaId: string | null) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <select
        id={id}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value === '' ? null : event.target.value)}
        className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
      >
        <option value="">Sin asignar</option>
        {items.map((item) => (
          <option key={item.id} value={item.id}>
            {mediaLabel(item)} · {item.width}×{item.height}
          </option>
        ))}
      </select>
    </div>
  );
}

function AltField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        maxLength={255}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Descripción accesible (opcional)"
        className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
      />
    </div>
  );
}

export function HomeAssignments() {
  const [state, setState] = useState<HomeFormState | null>(null);
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [assignmentsResponse, mediaResponse] = await Promise.all([
        fetch('/api/v1/home/assignments'),
        fetch('/api/v1/media?limit=100'),
      ]);
      const assignmentsPayload =
        await parseApiResponse<HomeAssignmentsResponse>(assignmentsResponse);
      const mediaPayload = await parseApiResponse<MediaListResponse>(mediaResponse);
      if (!assignmentsPayload.ok || !mediaPayload.ok) {
        setError(
          apiErrorMessage(
            !assignmentsPayload.ok ? assignmentsPayload : mediaPayload,
            'No se pudieron cargar las asignaciones.',
          ),
        );
        return;
      }
      const assignments = assignmentsPayload.data.assignments as HomeAssignment[];
      setState(buildHomeFormState(assignments));
      setMediaItems(mediaPayload.data.items);
    } catch {
      setError('No se pudieron cargar las asignaciones.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const updateHero = (index: number, patch: Partial<HomeFormState['heroes'][number]>) => {
    setState((current) => {
      if (current === null) return current;
      return {
        ...current,
        heroes: current.heroes.map((hero, currentIndex) =>
          currentIndex === index ? { ...hero, ...patch } : hero,
        ),
      };
    });
  };

  const updateBanner = (
    index: number,
    patch: Partial<HomeFormState['banners'][number]>,
  ) => {
    setState((current) => {
      if (current === null) return current;
      return {
        ...current,
        banners: current.banners.map((banner, currentIndex) =>
          currentIndex === index ? { ...banner, ...patch } : banner,
        ),
      };
    });
  };

  const save = async () => {
    if (state === null) return;
    const result = buildAssignmentsPayload(state);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const response = await fetch(
        '/api/v1/home/assignments',
        jsonAdminRequest('PUT', { assignments: result.assignments }),
      );
      const payload = await parseApiResponse<HomeAssignmentsResponse>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudo guardar el Home.'));
        return;
      }
      setState(buildHomeFormState(payload.data.assignments));
      setStatus('Home guardado correctamente.');
    } catch {
      setError('No se pudo guardar el Home.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-ink/75">Cargando asignaciones…</p>;
  }

  if (state === null) {
    return (
      <div role="alert" className="rounded-card border border-surface-alt bg-white p-6 shadow-soft">
        <h1 className="font-[family-name:var(--font-serif)] text-2xl text-ink">Home</h1>
        <p className="mt-3 text-sm text-ink">{error ?? 'No se pudo cargar el Home.'}</p>
      </div>
    );
  }

  return (
    <form
      aria-labelledby="home-title"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      className="grid gap-8"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 id="home-title" className="font-[family-name:var(--font-serif)] text-3xl text-ink">
            Home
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
        {status ?? ''}
      </div>
      {error !== null ? (
        <p role="alert" className="rounded-small bg-surface-alt px-3 py-2 text-sm text-ink">
          {error}
        </p>
      ) : null}

      <section aria-labelledby="heroes-title" className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="heroes-title" className="font-[family-name:var(--font-serif)] text-2xl text-ink">
            Diapositivas
          </h2>
          <button
            type="button"
            onClick={() => setState((current) => (current === null ? current : { ...current, heroes: addHero(current.heroes) }))}
            className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
          >
            Añadir diapositiva
          </button>
        </div>
        <p className="text-sm text-ink/75">
          Cada diapositiva necesita imagen de escritorio y móvil con la misma posición.
        </p>

        {state.heroes.length === 0 ? (
          <p className="rounded-card border border-surface-alt bg-white p-5 text-sm text-ink/75 shadow-soft">
            No hay diapositivas. Añade una para publicar el slider.
          </p>
        ) : (
          <ul className="grid gap-4">
            {state.heroes.map((hero, index) => (
              <li
                key={hero.position}
                className="rounded-card border border-surface-alt bg-white p-5 shadow-soft"
              >
                <fieldset>
                  <legend className="font-[family-name:var(--font-serif)] text-lg text-ink">
                    Diapositiva {index + 1}
                  </legend>
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <MediaSelect
                      id={`hero-desktop-${hero.position}`}
                      label="Imagen de escritorio"
                      value={hero.desktopMediaId}
                      items={mediaItems}
                      onChange={(mediaId) => updateHero(index, { desktopMediaId: mediaId })}
                    />
                    <MediaSelect
                      id={`hero-mobile-${hero.position}`}
                      label="Imagen móvil"
                      value={hero.mobileMediaId}
                      items={mediaItems}
                      onChange={(mediaId) => updateHero(index, { mobileMediaId: mediaId })}
                    />
                  </div>
                  <div className="mt-4">
                    <AltField
                      id={`hero-alt-${hero.position}`}
                      label="Alt del slide (opcional)"
                      value={hero.alt}
                      onChange={(value) => updateHero(index, { alt: value })}
                    />
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-label={`Subir diapositiva ${index + 1}`}
                      disabled={index === 0}
                      onClick={() =>
                        setState((current) =>
                          current === null
                            ? current
                            : { ...current, heroes: moveHero(current.heroes, index, -1) },
                        )
                      }
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt disabled:opacity-50"
                    >
                      Subir
                    </button>
                    <button
                      type="button"
                      aria-label={`Bajar diapositiva ${index + 1}`}
                      disabled={index === state.heroes.length - 1}
                      onClick={() =>
                        setState((current) =>
                          current === null
                            ? current
                            : { ...current, heroes: moveHero(current.heroes, index, 1) },
                        )
                      }
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt disabled:opacity-50"
                    >
                      Bajar
                    </button>
                    <button
                      type="button"
                      aria-label={`Eliminar diapositiva ${index + 1}`}
                      onClick={() =>
                        setState((current) =>
                          current === null
                            ? current
                            : { ...current, heroes: removeHero(current.heroes, index) },
                        )
                      }
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                    >
                      Eliminar
                    </button>
                  </div>
                </fieldset>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="brand-title" className="grid gap-4">
        <h2 id="brand-title" className="font-[family-name:var(--font-serif)] text-2xl text-ink">
          Marca
        </h2>
        <div className="grid gap-4 rounded-card border border-surface-alt bg-white p-5 shadow-soft md:grid-cols-2">
          <MediaSelect
            id="logo-media"
            label="Logo (header y footer)"
            value={state.logo.mediaId}
            items={mediaItems}
            onChange={(mediaId) =>
              setState((current) => (current === null ? current : { ...current, logo: { ...current.logo, mediaId } }))
            }
          />
          <AltField
            id="logo-alt"
            label="Alt del logo (opcional)"
            value={state.logo.alt}
            onChange={(value) =>
              setState((current) => (current === null ? current : { ...current, logo: { ...current.logo, alt: value } }))
            }
          />
          <MediaSelect
            id="og-media"
            label="Imagen OG"
            value={state.ogImage.mediaId}
            items={mediaItems}
            onChange={(mediaId) =>
              setState((current) =>
                current === null ? current : { ...current, ogImage: { ...current.ogImage, mediaId } },
              )
            }
          />
          <AltField
            id="og-alt"
            label="Alt de la imagen OG (opcional)"
            value={state.ogImage.alt}
            onChange={(value) =>
              setState((current) =>
                current === null ? current : { ...current, ogImage: { ...current.ogImage, alt: value } },
              )
            }
          />
        </div>
      </section>

      <section aria-labelledby="banners-title" className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2
            id="banners-title"
            className="font-[family-name:var(--font-serif)] text-2xl text-ink"
          >
            Banners editoriales
          </h2>
          <button
            type="button"
            onClick={() =>
              setState((current) =>
                current === null
                  ? current
                  : { ...current, banners: addBanner(current.banners) },
              )
            }
            className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
          >
            Añadir banner
          </button>
        </div>
        <p className="text-sm text-ink/75">
          Los banners se ordenan por posición (1 en adelante) y admiten un alt accesible.
        </p>

        {state.banners.length === 0 ? (
          <p className="rounded-card border border-surface-alt bg-white p-5 text-sm text-ink/75 shadow-soft">
            No hay banners editoriales. Añade uno para gestionarlo.
          </p>
        ) : (
          <ul className="grid gap-4">
            {state.banners.map((banner, index) => (
              <li
                key={banner.position}
                className="rounded-card border border-surface-alt bg-white p-5 shadow-soft"
              >
                <fieldset>
                  <legend className="font-[family-name:var(--font-serif)] text-lg text-ink">
                    Banner {index + 1}
                  </legend>
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <MediaSelect
                      id={`banner-media-${banner.position}`}
                      label="Imagen del banner"
                      value={banner.mediaId}
                      items={mediaItems}
                      onChange={(mediaId) => updateBanner(index, { mediaId })}
                    />
                    <AltField
                      id={`banner-alt-${banner.position}`}
                      label="Alt del banner (opcional)"
                      value={banner.alt}
                      onChange={(value) => updateBanner(index, { alt: value })}
                    />
                    <div className="grid gap-1.5 md:col-span-2">
                      <label
                        htmlFor={`banner-refkey-${banner.position}`}
                        className="text-sm font-medium text-ink"
                      >
                        Clave del banner (opcional)
                      </label>
                      <input
                        id={`banner-refkey-${banner.position}`}
                        type="text"
                        value={banner.refKey}
                        maxLength={200}
                        onChange={(event) => updateBanner(index, { refKey: event.target.value })}
                        placeholder="banner-2026"
                        className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
                      />
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-label={`Subir banner ${index + 1}`}
                      disabled={index === 0}
                      onClick={() =>
                        setState((current) =>
                          current === null
                            ? current
                            : { ...current, banners: moveBanner(current.banners, index, -1) },
                        )
                      }
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt disabled:opacity-50"
                    >
                      Subir
                    </button>
                    <button
                      type="button"
                      aria-label={`Bajar banner ${index + 1}`}
                      disabled={index === state.banners.length - 1}
                      onClick={() =>
                        setState((current) =>
                          current === null
                            ? current
                            : { ...current, banners: moveBanner(current.banners, index, 1) },
                        )
                      }
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt disabled:opacity-50"
                    >
                      Bajar
                    </button>
                    <button
                      type="button"
                      aria-label={`Eliminar banner ${index + 1}`}
                      onClick={() =>
                        setState((current) =>
                          current === null
                            ? current
                            : { ...current, banners: removeBanner(current.banners, index) },
                        )
                      }
                      className="rounded-small border border-surface-alt px-3 py-2 text-sm font-medium text-ink hover:bg-surface-alt"
                    >
                      Eliminar
                    </button>
                  </div>
                </fieldset>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="highlights-title" className="grid gap-4">
        <h2 id="highlights-title" className="font-[family-name:var(--font-serif)] text-2xl text-ink">
          Destacados 1–6
        </h2>
        <ul className="grid gap-4 md:grid-cols-2">
          {state.highlights.map((highlight, index) => {
            const productName =
              HIGHLIGHT_NAMES.get(highlight.refKey) ?? highlight.refKey;
            return (
              <li
                key={highlight.refKey}
                className="rounded-card border border-surface-alt bg-white p-5 shadow-soft"
              >
                <div className="grid gap-4">
                  <MediaSelect
                    id={`highlight-media-${highlight.refKey}`}
                    label={`Destacado ${index + 1} · ${productName}`}
                    value={highlight.mediaId}
                    items={mediaItems}
                    onChange={(mediaId) =>
                      setState((current) => {
                        if (current === null) return current;
                        return {
                          ...current,
                          highlights: current.highlights.map((item, currentIndex) =>
                            currentIndex === index ? { ...item, mediaId } : item,
                          ),
                        };
                      })
                    }
                  />
                  <AltField
                    id={`highlight-alt-${highlight.refKey}`}
                    label={`Alt del destacado ${index + 1} · ${productName} (opcional)`}
                    value={highlight.alt}
                    onChange={(value) =>
                      setState((current) => {
                        if (current === null) return current;
                        return {
                          ...current,
                          highlights: current.highlights.map((item, currentIndex) =>
                            currentIndex === index ? { ...item, alt: value } : item,
                          ),
                        };
                      })
                    }
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </form>
  );
}
