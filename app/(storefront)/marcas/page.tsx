import type { Metadata } from 'next';
import { CatalogShell } from '@/components/catalog/CatalogShell';
import { loadPlpData, loadPlpFacets } from '@/lib/catalog-plp';
import { trackPlpView } from '@/lib/analytics-events';
import { buildBreadcrumbJsonLd, buildItemListJsonLd, resolveCanonicalAndRobots } from '@/lib/catalog-plp-shared';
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
  const { canonicalPath, robots } = resolveCanonicalAndRobots('marcas', sp);
  return {
    title: "Marcas | D'Adriana",
    description: 'Conoce las marcas disponibles en D\'Adriana y explora sus productos.',
    alternates: { canonical: canonicalPath },
    robots,
  };
}

export default async function MarcasPage({ searchParams }: PageProps) {
  const sp = toURLSearchParams(await searchParams);
  const [data, facets] = await Promise.all([loadPlpData(sp), loadPlpFacets(sp, 'marcas')]);
  trackPlpView({ category: 'marcas', result_count: data.total, has_filters: facets.activeChips.length > 0, sort: data.filters.sort, q_present: !!data.filters.q });
  const { robots } = resolveCanonicalAndRobots('marcas', sp);
  return (
    <>
      {robots.index ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeProductJsonLd(buildBreadcrumbJsonLd('marcas', 'Marcas')) }} /> : null}
      {robots.index ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeProductJsonLd(buildItemListJsonLd(data.items, 'marcas')) }} /> : null}
      <CatalogShell
        route="marcas"
        title="Marcas"
        description="Explora las marcas que encontrarás en D'Adriana. Abre la ficha de cada producto para ver detalles y comprar por WhatsApp."
        data={data}
        facets={facets}
        searchParamsString={sp.toString()}
      />
    </>
  );
}
