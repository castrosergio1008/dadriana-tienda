'use client';

import { useRouter } from 'next/navigation';
import { buildPlpHref, type PlpRouteKey } from '@/lib/catalog-plp-shared';

type CatalogSortProps = {
  route: PlpRouteKey;
  searchParamsString: string;
  currentSort: 'newest' | 'price_asc' | 'price_desc';
};

const OPTIONS: { value: CatalogSortProps['currentSort']; label: string }[] = [
  { value: 'newest', label: 'Más recientes' },
  { value: 'price_asc', label: 'Precio: menor a mayor' },
  { value: 'price_desc', label: 'Precio: mayor a menor' },
];

export function CatalogSort({ route, searchParamsString, currentSort }: CatalogSortProps) {
  const router = useRouter();
  const searchParams = new URLSearchParams(searchParamsString);

  return (
    <label className="flex items-center gap-2 text-sm text-ink/75">
      <span className="whitespace-nowrap font-medium">Ordenar por</span>
      <select
        value={currentSort}
        onChange={(event) => {
          const href = buildPlpHref(route, searchParams, { sort: event.target.value });
          router.push(href);
        }}
        className="min-h-11 rounded-lg border border-surface-alt bg-white px-3 text-sm text-ink focus:border-primary focus:outline-none"
        aria-label="Ordenar productos"
      >
        {OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
