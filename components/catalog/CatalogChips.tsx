import Link from 'next/link';
import { buildPlpHref, type PlpRouteKey } from '@/lib/catalog-plp';

type Chip = { key: string; label: string; href: string };

export function CatalogChips({ chips, route }: { chips: Chip[]; route: PlpRouteKey }) {
  if (chips.length === 0) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2" aria-label="Filtros activos">
      {chips.map((chip) => (
        <Link
          key={chip.key}
          href={chip.href}
          className="inline-flex min-h-9 items-center gap-2 rounded-full border border-primary/25 bg-white px-3 text-sm text-ink hover:border-primary hover:text-primary"
        >
          <span>{chip.label}</span>
          <span aria-hidden="true">×</span>
          <span className="sr-only">(quitar filtro)</span>
        </Link>
      ))}
      <Link
        href={buildPlpHref(route, new URLSearchParams(), {})}
        className="inline-flex min-h-9 items-center px-2 text-sm font-medium text-primary underline underline-offset-4"
      >
        Limpiar todo
      </Link>
    </div>
  );
}
