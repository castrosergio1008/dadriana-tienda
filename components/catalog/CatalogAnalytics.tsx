'use client';

import { useEffect, useRef } from 'react';
import { trackPlpSearch, trackPlpViewItemList } from '@/lib/analytics-events';

type Props = {
  category: string;
  resultCount: number;
  filters: Record<string, unknown>;
  q: string | null;
};

export function CatalogAnalytics({ category, resultCount, filters, q }: Props) {
  const lastKeyRef = useRef<string>('');

  useEffect(() => {
    const key = JSON.stringify({ category, resultCount, filters, q });
    if (lastKeyRef.current === key) return;
    lastKeyRef.current = key;

    trackPlpViewItemList({ category, filters, result_count: resultCount });
    if (q) {
      trackPlpSearch({ search_term: q, result_count: resultCount });
    }
  }, [category, resultCount, filters, q]);

  return null;
}
