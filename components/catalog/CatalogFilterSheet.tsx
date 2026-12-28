'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { buildPlpHref, type PlpFacets, type PlpRouteKey } from '@/lib/catalog-plp-shared';

type Props = {
  route: PlpRouteKey;
  searchParamsString: string;
  facets: PlpFacets;
};

function pesosFromCentsParam(searchParams: URLSearchParams, key: string): string {
  const value = searchParams.get(key);
  if (!value || !/^\d+$/.test(value)) return '';
  return String(Math.round(Number(value) / 100));
}

function countDraft(form: HTMLFormElement | null): number {
  if (!form) return 0;
  const data = new FormData(form);
  let n = 0;
  for (const [key, value] of data.entries()) {
    if (key === 'q' || key === 'sort') continue;
    if (String(value).trim() !== '') n += 1;
  }
  return n;
}

export function CatalogFilterSheet({ route, searchParamsString, facets }: Props) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [draftCount, setDraftCount] = useState(0);
  const sp = useMemo(() => new URLSearchParams(searchParamsString), [searchParamsString]);
  const q = sp.get('q') ?? '';
  const sort = sp.get('sort') ?? 'newest';

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      setDraftCount(countDraft(formRef.current));
    }
    if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function apply() {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    const next = new URLSearchParams();
    const qValue = String(data.get('q') ?? '').trim();
    const sortValue = String(data.get('sort') ?? 'newest').trim();
    if (qValue) next.set('q', qValue);
    if (sortValue && sortValue !== 'newest') next.set('sort', sortValue);
    for (const value of data.getAll('usage')) {
      const v = String(value).trim();
      if (v) next.append('usage', v);
    }
    for (const value of data.getAll('skin')) {
      const v = String(value).trim();
      if (v) next.append('skin', v);
    }
    const line = String(data.get('line') ?? '').trim();
    if (line) next.set('line', line);
    const minPesos = String(data.get('minPricePesos') ?? '').trim();
    const maxPesos = String(data.get('maxPricePesos') ?? '').trim();
    if (/^\d+$/.test(minPesos) && minPesos !== '0') next.set('minPriceCents', String(Number(minPesos) * 100));
    if (/^\d+$/.test(maxPesos) && maxPesos !== '0') next.set('maxPriceCents', String(Number(maxPesos) * 100));
    if (data.get('available') === 'true') next.set('available', 'true');

    const href = buildPlpHref(route, next, {});
    // buildPlpHref reset cursor; also ensure we don't keep stale params
    const url = new URL(href, 'https://example.test');
    router.push(url.pathname + (url.search ? url.search : ''));
    setOpen(false);
  }

  const activeCount = facets.activeChips.length;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 items-center rounded-full border border-primary px-4 text-sm font-semibold text-primary"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        Filtros{activeCount > 0 ? ` (${activeCount})` : ''}
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby="catalog-filters-title"
        className="m-0 mt-auto h-[85dvh] w-full max-w-full rounded-t-2xl border-0 bg-white p-0 backdrop:bg-black/40 open:flex open:flex-col"
        onCancel={(e) => { e.preventDefault(); close(); }}
        onClose={() => setOpen(false)}
      >
        <div className="flex items-center justify-between border-b border-surface-alt px-4 py-3">
          <h2 id="catalog-filters-title" className="text-base font-semibold text-ink">Filtros</h2>
          <button type="button" onClick={close} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink" aria-label="Cerrar filtros">
            ×
          </button>
        </div>

        <form
          ref={formRef}
          className="flex-1 overflow-y-auto px-4 py-4"
          onChange={() => setDraftCount(countDraft(formRef.current))}
        >
          {q ? <input type="hidden" name="q" value={q} /> : null}
          <input type="hidden" name="sort" value={sort} />

          {facets.lines.length > 0 ? (
            <fieldset className="mb-5 space-y-2">
              <legend className="mb-2 text-sm font-semibold text-ink">Línea</legend>
              <label className="flex min-h-11 items-center gap-3 text-sm text-ink/80">
                <input type="radio" name="line" value="" defaultChecked={!facets.lines.some((o) => o.selected)} />
                <span>Todas</span>
              </label>
              {facets.lines.map((option) => (
                <label key={option.value} className="flex min-h-11 items-center gap-3 text-sm text-ink/80">
                  <input type="radio" name="line" value={option.value} defaultChecked={option.selected} />
                  <span className="flex-1">{option.label}</span>
                  <span className="text-xs text-ink/55">({option.count})</span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {facets.usage.length > 0 ? (
            <fieldset className="mb-5 space-y-2">
              <legend className="mb-2 text-sm font-semibold text-ink">Momento de uso</legend>
              {facets.usage.map((option) => (
                <label key={option.value} className="flex min-h-11 items-center gap-3 text-sm text-ink/80">
                  <input type="checkbox" name="usage" value={option.value} defaultChecked={option.selected} />
                  <span className="flex-1">{option.label}</span>
                  <span className="text-xs text-ink/55">({option.count})</span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {facets.skin.length > 0 ? (
            <fieldset className="mb-5 space-y-2">
              <legend className="mb-2 text-sm font-semibold text-ink">Tipo de piel</legend>
              {facets.skin.map((option) => (
                <label key={option.value} className="flex min-h-11 items-center gap-3 text-sm text-ink/80">
                  <input type="checkbox" name="skin" value={option.value} defaultChecked={option.selected} />
                  <span className="flex-1">{option.label}</span>
                  <span className="text-xs text-ink/55">({option.count})</span>
                </label>
              ))}
            </fieldset>
          ) : null}

          <fieldset className="mb-5 space-y-2">
            <legend className="mb-2 text-sm font-semibold text-ink">Precio (COP)</legend>
            <p className="text-xs text-ink/60">Filtra por precio en pesos colombianos (IVA incluido).</p>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-ink/70">Mínimo
                <input type="number" name="minPricePesos" min={0} inputMode="numeric" defaultValue={pesosFromCentsParam(sp, 'minPriceCents')} className="mt-1 min-h-11 w-full rounded-lg border border-surface-alt px-3 text-sm text-ink" placeholder="0" />
              </label>
              <label className="text-xs text-ink/70">Máximo
                <input type="number" name="maxPricePesos" min={0} inputMode="numeric" defaultValue={pesosFromCentsParam(sp, 'maxPriceCents')} className="mt-1 min-h-11 w-full rounded-lg border border-surface-alt px-3 text-sm text-ink" placeholder="200000" />
              </label>
            </div>
          </fieldset>

          <fieldset className="mb-5 space-y-2">
            <legend className="mb-2 text-sm font-semibold text-ink">Disponibilidad</legend>
            <label className="flex min-h-11 items-center gap-3 text-sm text-ink/80">
              <input type="checkbox" name="available" value="true" defaultChecked={facets.selectedAvailable} />
              <span className="flex-1">Solo disponibles</span>
              <span className="text-xs text-ink/55">({facets.availableCount})</span>
            </label>
          </fieldset>
        </form>

        <div className="sticky bottom-0 border-t border-surface-alt bg-white p-4">
          <button type="button" onClick={apply} className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-primary px-4 text-sm font-semibold text-white">
            Aplicar ({draftCount})
          </button>
        </div>
      </dialog>
    </>
  );
}
