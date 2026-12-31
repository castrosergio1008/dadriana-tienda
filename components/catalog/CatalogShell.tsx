import { Fragment } from 'react';
import Link from 'next/link';
import { ProductCard } from '@/components/ProductCard';
import { buildPlpHref, type PlpData, type PlpFacets, type PlpRouteKey } from '@/lib/catalog-plp';
import { CatalogSort } from './CatalogSort';
import { CatalogFilterRail } from './CatalogFilterRail';
import { CatalogFilterSheet } from './CatalogFilterSheet';
import { CatalogChips } from './CatalogChips';
import { CatalogScrollRestore } from './CatalogScrollRestore';
import { CatalogAnalytics } from './CatalogAnalytics';

type CatalogShellProps = {
  route: PlpRouteKey;
  title: string;
  description?: string;
  data: PlpData;
  facets: PlpFacets;
  searchParamsString: string;
  centerTitle?: boolean;
};

const ROUTE_LABELS: Record<PlpRouteKey, string> = {
  catalogo: 'Catálogo',
  buscar: 'Buscar',
  piel: 'Piel',
  cabello: 'Cabello',
  marcas: 'Marcas',
};

export function CatalogShell({ route, title, description, data, facets, searchParamsString, centerTitle = false }: CatalogShellProps) {
  const label = ROUTE_LABELS[route];
  const isCatalogRoute = route === 'catalogo';
  const searchParams = new URLSearchParams(searchParamsString);
  const hasFilters = facets.activeChips.length > 0;
  const showing = data.items.length;
  const hasCursor = searchParams.has('cursor') && (searchParams.get('cursor') ?? '').trim() !== '';
  const nextPageHref = data.nextCursor
    ? buildPlpHref(route, searchParams, { cursor: data.nextCursor })
    : null;
  const firstPageHref = hasCursor ? buildPlpHref(route, searchParams, { cursor: null }) : null;

  return (
    <main id="main" className="w-full px-5 py-8 md:px-8 md:py-10 lg:px-10">
      <CatalogScrollRestore />
      <CatalogAnalytics
        category={route}
        resultCount={data.total}
        filters={{
          ...(data.filters.line ? { line: data.filters.line } : {}),
          ...(data.filters.usage.length ? { usage: data.filters.usage } : {}),
          ...(data.filters.skin.length ? { skin: data.filters.skin } : {}),
          ...(data.filters.minPriceCents !== null ? { minPriceCents: String(data.filters.minPriceCents) } : {}),
          ...(data.filters.maxPriceCents !== null ? { maxPriceCents: String(data.filters.maxPriceCents) } : {}),
          ...(data.filters.available ? { available: true } : {}),
          ...(data.filters.q ? { q: data.filters.q } : {}),
        }}
        q={data.filters.q}
      />
      <nav aria-label="Breadcrumb" className="mb-4 text-sm text-ink/70">
        <ol className="flex flex-wrap items-center gap-2">
          <li><Link href="/" className="hover:text-primary hover:underline">Inicio</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page" className="font-medium text-ink">{label}</li>
        </ol>
      </nav>

      <header className={centerTitle ? 'mb-6 flex flex-col items-center gap-4 text-center' : 'mb-6 flex flex-wrap items-end justify-between gap-4'}>
        <div className={centerTitle ? 'w-full text-center' : undefined}>
          {isCatalogRoute ? null : (
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">D&apos;Adriana</p>
          )}
          {isCatalogRoute ? (
            <h1 className="catalog-title mt-2 font-[family-name:var(--font-display)] text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              {title.split(' ').map((word, index) => (
                <Fragment key={`${word}-${index}`}>
                  {index > 0 ? ' ' : null}
                  <span className="catalog-title__word" style={{ animationDelay: `${index * 80}ms` }}>
                    {word}
                  </span>
                </Fragment>
              ))}
            </h1>
          ) : (
            <h1 className="mt-2 font-[family-name:var(--font-display)] text-3xl font-semibold tracking-tight text-ink sm:text-4xl">{title}</h1>
          )}
          {description ? (
            <p className={centerTitle ? 'mx-auto mt-2 max-w-2xl text-center text-sm text-ink/75 sm:text-base' : 'mt-2 max-w-2xl text-sm text-ink/75 sm:text-base'}>{description}</p>
          ) : null}
          {isCatalogRoute ? null : (
            <p className="mt-3 text-sm text-ink/70">
              <strong className="text-ink">{data.total}</strong> {data.total === 1 ? 'producto' : 'productos'}
              {' · IVA incluido'}
              {hasFilters ? ' · filtros aplicados' : ''}
            </p>
          )}
        </div>
        <div className="flex items-center gap-3">
          <div className="lg:hidden">
            <CatalogFilterSheet route={route} searchParamsString={searchParamsString} facets={facets} />
          </div>
          {isCatalogRoute ? null : (
            <CatalogSort route={route} searchParamsString={searchParamsString} currentSort={data.filters.sort} />
          )}
        </div>
      </header>

      <div className="lg:grid lg:grid-cols-[280px_minmax(0,1fr)] lg:gap-8">
        <aside className="hidden lg:block">
          <CatalogFilterRail route={route} searchParamsString={searchParamsString} facets={facets} />
        </aside>

        <section aria-label="Resultados">
          <CatalogChips chips={facets.activeChips} route={route} />

          {data.items.length === 0 ? (
            <div className="rounded-2xl border border-surface-alt bg-surface px-6 py-12 text-center" aria-live="polite">
              <h2 className="font-[family-name:var(--font-display)] text-2xl font-semibold text-ink">No encontramos productos para mostrar</h2>
              <p className="mx-auto mt-3 max-w-xl text-sm text-ink/75">
                {hasFilters
                  ? 'Prueba quitando filtros o buscando con otra palabra. También puedes limpiar los filtros para ver todo el catálogo.'
                  : 'Estamos preparando el catálogo. Muy pronto encontrarás aquí los productos disponibles.'}
              </p>
              {hasFilters ? (
                <div className="mt-6">
                  <Link href={buildPlpHref(route, new URLSearchParams(), {})} className="inline-flex min-h-11 items-center rounded-full border border-primary px-5 text-sm font-semibold text-primary hover:bg-primary/5">
                    Limpiar filtros
                  </Link>
                </div>
              ) : null}
              {hasFilters && data.suggestions.length > 0 ? (
                <div className="mt-10 text-left">
                  <h3 className="text-sm font-semibold uppercase tracking-[0.12em] text-ink/70">Te puede interesar (no coinciden con tus filtros)</h3>
                  <ul className="mt-4 grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4" aria-label="Productos sugeridos">
                    {data.suggestions.map((product) => (
                      <li key={product.slug} className="min-w-0">
                        <ProductCard product={product} showPrice showBagButton />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : (
            <>
              <p className="mb-4 text-sm text-ink/70" aria-live="polite">
                Mostrando <strong className="text-ink">{showing}</strong> de <strong className="text-ink">{data.total}</strong> productos{hasCursor ? ' (página siguiente)' : ''}
              </p>
              <ul className="grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4" aria-label="Productos">
                {data.items.map((product, index) => (
                  <li key={product.slug} className="min-w-0">
                    <ProductCard
                      product={product}
                      showPrice
                      priority={index < 4}
                      showBagButton
                    />
                  </li>
                ))}
              </ul>

              {(nextPageHref || firstPageHref) ? (
                <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                  {firstPageHref ? (
                    <Link
                      href={firstPageHref}
                      className="inline-flex min-h-11 items-center rounded-full border border-surface-alt px-6 text-sm font-semibold text-ink transition hover:border-primary hover:text-primary"
                    >
                      Volver al inicio
                    </Link>
                  ) : null}
                  {nextPageHref ? (
                    <Link
                      href={nextPageHref}
                      scroll={false}
                      className="inline-flex min-h-11 items-center rounded-full border border-primary px-6 text-sm font-semibold text-primary transition hover:bg-primary hover:text-white"
                    >
                      Siguiente página
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </section>
      </div>

      {isCatalogRoute ? null : (
        <section className="mt-12 space-y-8">
          {(facets.usage.some((o) => o.count > 0) || facets.skin.some((o) => o.count > 0)) ? (
            <div className="rounded-2xl border border-surface-alt bg-white px-6 py-6">
              <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold text-ink">Compra por necesidad</h2>
              <p className="mt-2 text-sm text-ink/75">Elige una necesidad real y te mostramos productos disponibles en esa categoría.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {facets.usage.filter((o) => o.count > 0).map((o) => (
                  <Link key={`usage-${o.value}`} href={buildPlpHref(route, new URLSearchParams(), { usage: [o.value] })} className="inline-flex min-h-10 items-center rounded-full border border-primary/25 px-4 text-sm text-primary hover:bg-primary/5">
                    {o.label}
                  </Link>
                ))}
                {facets.skin.filter((o) => o.count > 0).map((o) => (
                  <Link key={`skin-${o.value}`} href={buildPlpHref(route, new URLSearchParams(), { skin: [o.value] })} className="inline-flex min-h-10 items-center rounded-full border border-primary/25 px-4 text-sm text-primary hover:bg-primary/5">
                    Piel {o.label.toLowerCase()}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          {facets.lines.length > 0 ? (
            <div className="rounded-2xl border border-surface-alt bg-white px-6 py-6">
              <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold text-ink">Explora por línea</h2>
              <p className="mt-2 text-sm text-ink/75">Líneas con productos publicados disponibles en la tienda.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {facets.lines.filter((o) => o.count > 0).map((o) => (
                  <Link key={o.value} href={`/lineas/${o.value}`} className="inline-flex min-h-10 items-center rounded-full border border-primary/25 px-4 text-sm text-primary hover:bg-primary/5">
                    {o.label}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          <div className="rounded-2xl bg-surface px-6 py-6">
            <h2 className="font-[family-name:var(--font-display)] text-xl font-semibold text-ink">Compra con asesoría real</h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-ink/75">
              Explora el catálogo, abre la ficha del producto que te interese y finaliza tu compra por WhatsApp con el equipo de D&apos;Adriana. Los precios incluyen IVA y la disponibilidad puede variar.
            </p>
          </div>
        </section>
      )}
    </main>
  );
}
