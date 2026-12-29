'use client';

import { getPlpRoutePath, pesosFromCentsParam, type PlpFacets, type PlpRouteKey } from '@/lib/catalog-plp-shared';
import { useAutoApplyFilters } from './useAutoApplyFilters';

type Props = {
  route: PlpRouteKey;
  searchParamsString: string;
  facets: PlpFacets;
};

export function CatalogFilterRail({ route, searchParamsString, facets }: Props) {
  const sp = new URLSearchParams(searchParamsString);
  const action = getPlpRoutePath(route);
  const q = sp.get('q') ?? '';
  const sort = sp.get('sort') ?? 'newest';
  const { formRef, handleFormSubmit, handleFormChange, handlePriceBlur, handlePriceKeyDown } =
    useAutoApplyFilters(route, searchParamsString, facets);

  return (
    <form
      ref={formRef}
      method="get"
      action={action}
      onSubmit={handleFormSubmit}
      onChange={handleFormChange}
      className="sticky top-24 space-y-6 rounded-2xl border border-surface-alt bg-white p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">Filtros</h2>
      </div>

      {q ? <input type="hidden" name="q" value={q} /> : null}
      {sort && sort !== 'newest' ? <input type="hidden" name="sort" value={sort} /> : null}

      {facets.lines.length > 0 ? (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold text-ink">Línea</legend>
          <label className="flex min-h-11 items-center gap-2 text-sm text-ink/80">
            <input type="radio" name="line" value="" defaultChecked={!facets.lines.some((o) => o.selected)} />
            <span>Todas</span>
          </label>
          {facets.lines.map((option) => (
            <label key={option.value} className="flex min-h-11 items-center gap-2 text-sm text-ink/80">
              <input type="radio" name="line" value={option.value} defaultChecked={option.selected} />
              <span className="flex-1">{option.label}</span>
              <span className="text-xs text-ink/55">({option.count})</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      {facets.usage.length > 0 ? (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold text-ink">Momento de uso</legend>
          {facets.usage.map((option) => (
            <label key={option.value} className="flex min-h-11 items-center gap-2 text-sm text-ink/80">
              <input type="checkbox" name="usage" value={option.value} defaultChecked={option.selected} />
              <span className="flex-1">{option.label}</span>
              <span className="text-xs text-ink/55">({option.count})</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      {facets.skin.length > 0 ? (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold text-ink">Tipo de piel</legend>
          {facets.skin.map((option) => (
            <label key={option.value} className="flex min-h-11 items-center gap-2 text-sm text-ink/80">
              <input type="checkbox" name="skin" value={option.value} defaultChecked={option.selected} />
              <span className="flex-1">{option.label}</span>
              <span className="text-xs text-ink/55">({option.count})</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-semibold text-ink">Precio (COP)</legend>
        <p className="text-xs text-ink/60">Filtra por precio en pesos colombianos (IVA incluido).</p>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-ink/70">
            Mínimo
            <input
              type="number"
              name="minPricePesos"
              min={0}
              inputMode="numeric"
              defaultValue={pesosFromCentsParam(sp, 'minPriceCents')}
              onBlur={handlePriceBlur}
              onKeyDown={handlePriceKeyDown}
              className="mt-1 min-h-11 w-full rounded-lg border border-surface-alt px-3 text-sm text-ink"
              placeholder="0"
            />
          </label>
          <label className="text-xs text-ink/70">
            Máximo
            <input
              type="number"
              name="maxPricePesos"
              min={0}
              inputMode="numeric"
              defaultValue={pesosFromCentsParam(sp, 'maxPriceCents')}
              onBlur={handlePriceBlur}
              onKeyDown={handlePriceKeyDown}
              className="mt-1 min-h-11 w-full rounded-lg border border-surface-alt px-3 text-sm text-ink"
              placeholder="200000"
            />
          </label>
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-semibold text-ink">Disponibilidad</legend>
        <label className="flex min-h-11 items-center gap-2 text-sm text-ink/80">
          <input type="checkbox" name="available" value="true" defaultChecked={facets.selectedAvailable} />
          <span className="flex-1">Solo disponibles</span>
          <span className="text-xs text-ink/55">({facets.availableCount})</span>
        </label>
      </fieldset>
    </form>
  );
}
