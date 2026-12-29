import type { Metadata } from 'next';
import { CatalogShell } from '@/components/catalog/CatalogShell';
import { loadPlpData, loadPlpFacets } from '@/lib/catalog-plp';
import { trackPlpView } from '@/lib/analytics-events';
import { buildBreadcrumbJsonLd, buildItemListJsonLd, resolveCanonicalAndRobots } from '@/lib/catalog-plp-shared';
import { serializeProductJsonLd } from '@/lib/product-seo';

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function toURLSearchParams(sp: Record<string, string | string[] | undefined>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(sp)) {
    if (Array.isArray(value)) {
      for (const v of value) params.append(key, v);
    } else if (value !== undefined) {
      params.set(key, value);
    }
  }
  return params;
}

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const sp = toURLSearchParams(await searchParams);
  const { canonicalPath, robots } = resolveCanonicalAndRobots('catalogo', sp);
  return {
    title: "Catálogo | D'Adriana",
    description: 'Explora el catálogo de D\'Adriana y encuentra productos para piel y cabello. Filtra por necesidad, tipo de piel, precio y disponibilidad.',
    alternates: { canonical: canonicalPath },
    robots,
  };
}

export default async function CatalogoPage({ searchParams }: PageProps) {
  const sp = toURLSearchParams(await searchParams);
  const [data, facets] = await Promise.all([loadPlpData(sp), loadPlpFacets(sp, 'catalogo')]);
  trackPlpView({ category: 'catalogo', result_count: data.total, has_filters: facets.activeChips.length > 0, sort: data.filters.sort, q_present: !!data.filters.q });
  const { robots } = resolveCanonicalAndRobots('catalogo', sp);
  const showJsonLd = robots.index;

  return (
    <>
      {showJsonLd ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeProductJsonLd(buildBreadcrumbJsonLd('catalogo', 'Catálogo')) }}
        />
      ) : null}
      {showJsonLd ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeProductJsonLd(buildItemListJsonLd(data.items, 'catalogo')) }}
        />
      ) : null}
      <CatalogShell
        route="catalogo"
        title="Todos nuestros productos"
        centerTitle
        description="Descubre productos seleccionados para tu rutina de piel y cabello. Filtra por lo que necesitas y abre la ficha para comprar por WhatsApp."
        data={data}
        facets={facets}
        searchParamsString={sp.toString()}
      />
    </>
  );
}
