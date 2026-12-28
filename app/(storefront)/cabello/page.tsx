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
  const { canonicalPath, robots } = resolveCanonicalAndRobots('cabello', sp);
  return {
    title: "Cabello | D'Adriana",
    description: 'Productos para el cuidado del cabello en D\'Adriana. Descubre opciones para tu rutina y compra por WhatsApp.',
    alternates: { canonical: canonicalPath },
    robots,
  };
}

export default async function CabelloPage({ searchParams }: PageProps) {
  const sp = toURLSearchParams(await searchParams);
  const [data, facets] = await Promise.all([loadPlpData(sp), loadPlpFacets(sp, 'cabello')]);
  trackPlpView({ category: 'cabello', result_count: data.total, has_filters: facets.activeChips.length > 0, sort: data.filters.sort, q_present: !!data.filters.q });
  const { robots } = resolveCanonicalAndRobots('cabello', sp);
  return (
    <>
      {robots.index ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeProductJsonLd(buildBreadcrumbJsonLd('cabello', 'Cabello')) }} /> : null}
      {robots.index ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeProductJsonLd(buildItemListJsonLd(data.items, 'cabello')) }} /> : null}
      <CatalogShell
        route="cabello"
        title="Cabello"
        description="Encuentra productos para limpiar, hidratar y tratar tu cabello. Abre la ficha para conocer detalles y comprar por WhatsApp."
        data={data}
        facets={facets}
        searchParamsString={sp.toString()}
      />
    </>
  );
}
