import type { Metadata } from 'next';
import { CatalogShell } from '@/components/catalog/CatalogShell';
import { loadPlpData, loadPlpFacets } from '@/lib/catalog-plp';
import { trackPlpView } from '@/lib/analytics-events';
import { buildBreadcrumbJsonLd, resolveCanonicalAndRobots } from '@/lib/catalog-plp-shared';
import { serializeProductJsonLd } from '@/lib/product-seo';

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function toURLSearchParams(sp: Record<string, string | string[] | undefined>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(sp)) {
    if (Array.isArray(value)) for (const v of value) params.append(key, v);
    else if (value !== undefined) params.set(key, value);
  }
  return params;
}

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const sp = toURLSearchParams(await searchParams);
  const { canonicalPath, robots } = resolveCanonicalAndRobots('buscar', sp);
  const q = sp.get('q')?.trim();
  return {
    title: q ? `Buscar: ${q} | D'Adriana` : "Buscar | D'Adriana",
    description: 'Busca productos de D\'Adriana por nombre, marca o referencia.',
    alternates: { canonical: canonicalPath },
    robots,
  };
}

export default async function BuscarPage({ searchParams }: PageProps) {
  const sp = toURLSearchParams(await searchParams);
  const [data, facets] = await Promise.all([loadPlpData(sp), loadPlpFacets(sp, 'buscar')]);
  trackPlpView({ category: 'buscar', result_count: data.total, has_filters: facets.activeChips.length > 0, sort: data.filters.sort, q_present: !!data.filters.q });
  const q = data.filters.q;
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeProductJsonLd(buildBreadcrumbJsonLd('buscar', 'Buscar')) }} />
      <CatalogShell
        route="buscar"
        title={q ? `Resultados para “${q}”` : 'Buscar'}
        description={q ? 'Estos son los productos que coinciden con tu búsqueda.' : 'Escribe en la lupa del encabezado para buscar productos por nombre, marca o referencia.'}
        data={data}
        facets={facets}
        searchParamsString={sp.toString()}
      />
    </>
  );
}
