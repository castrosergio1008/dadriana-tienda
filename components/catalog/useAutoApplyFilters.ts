'use client';

import { useCallback, useEffect, useRef, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  buildFilterHref,
  shouldAutoApplyOnChange,
  type PlpFacets,
  type PlpRouteKey,
} from '@/lib/catalog-plp-shared';

/**
 * Auto-applies filter forms without submit buttons:
 * - checkboxes and radios apply immediately on change;
 * - the price range slider commits on pointer release or keyboard interaction
 *   via `applyForm` (never while dragging);
 * - uncontrolled inputs are never overwritten by intermediate renders of our own
 *   filter navigations (so rapid clicks compose without flicker or lost clicks);
 * - external URL changes (chips, clear-all, sort, Back/Forward) sync DOM properties
 *   directly instead of remounting, so focus is never lost.
 */
/** Safety bound so a superseded burst can never keep refs pending indefinitely. */
const FILTER_BURST_MAX_AGE_MS = 5_000;

export function useAutoApplyFilters(
  route: PlpRouteKey,
  searchParamsString: string,
  facets: PlpFacets,
) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const latestPushedQueryRef = useRef<string | null>(null);
  const pendingQueriesRef = useRef<Set<string>>(new Set());
  const burstStartedAtRef = useRef<number>(0);

  const resetOwnNavigationTracking = useCallback(() => {
    pendingQueriesRef.current.clear();
    latestPushedQueryRef.current = null;
    burstStartedAtRef.current = 0;
  }, []);

  // External navigation intents (Back/Forward, chips, clear-all, sort, pagination)
  // clear self-push tracking in the capture phase, before Next's router handles the
  // event. This ensures a popstate or Link landing on a query from an earlier
  // in-flight burst is always treated as external and synced from server state.
  useEffect(() => {
    const handleExternalIntent = (event: Event) => {
      if (event.type === 'popstate') {
        resetOwnNavigationTracking();
        return;
      }
      const form = formRef.current;
      const target = event.target;
      if (!form || !(target instanceof Node) || !form.contains(target)) {
        resetOwnNavigationTracking();
      }
    };

    window.addEventListener('popstate', handleExternalIntent, true);
    document.addEventListener('click', handleExternalIntent, true);
    document.addEventListener('change', handleExternalIntent, true);
    return () => {
      window.removeEventListener('popstate', handleExternalIntent, true);
      document.removeEventListener('click', handleExternalIntent, true);
      document.removeEventListener('change', handleExternalIntent, true);
    };
  }, [resetOwnNavigationTracking]);

  const applyForm = useCallback(
    (form: HTMLFormElement | null) => {
      if (!form) return;
      const href = buildFilterHref(route, new FormData(form));
      const query = new URL(href, window.location.origin).search.slice(1);
      if (latestPushedQueryRef.current === null) {
        burstStartedAtRef.current = Date.now();
      }
      latestPushedQueryRef.current = query;
      pendingQueriesRef.current.add(query);
      router.push(href, { scroll: false });
    },
    [route, router],
  );

  useEffect(() => {
    const burstExpired =
      latestPushedQueryRef.current !== null &&
      Date.now() - burstStartedAtRef.current > FILTER_BURST_MAX_AGE_MS;

    if (!burstExpired && pendingQueriesRef.current.has(searchParamsString)) {
      // Result of one of our own filter pushes within the active burst: the
      // uncontrolled DOM already reflects every user click, so leave it untouched.
      if (latestPushedQueryRef.current === searchParamsString) {
        resetOwnNavigationTracking();
      }
      return;
    }

    // External navigation (chips, clear-all, sort, pagination, Back/Forward) or an
    // expired burst: sync DOM inputs from committed URL/facets without remounting.
    resetOwnNavigationTracking();

    const form = formRef.current;
    if (!form) return;

    const lineValues = new Set(facets.lines.filter((o) => o.selected).map((o) => o.value));
    const usageValues = new Set(facets.usage.filter((o) => o.selected).map((o) => o.value));
    const skinValues = new Set(facets.skin.filter((o) => o.selected).map((o) => o.value));

    for (const element of Array.from(form.elements)) {
      if (!(element instanceof HTMLInputElement) || element.type === 'hidden') continue;

      if (element.type === 'checkbox') {
        // Property assignment keeps focus while reflecting server state (incl. Back/Forward).
        if (element.name === 'available') {
          element.checked = facets.selectedAvailable;
        } else if (element.name === 'usage') {
          element.checked = usageValues.has(element.value);
        } else if (element.name === 'skin') {
          element.checked = skinValues.has(element.value);
        }
      } else if (element.type === 'radio' && element.name === 'line') {
        element.checked = lineValues.size > 0
          ? lineValues.has(element.value)
          : element.value === '';
      }
    }
  }, [facets, searchParamsString, resetOwnNavigationTracking]);

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
  }

  function handleFormChange(event: FormEvent<HTMLFormElement>) {
    const target = event.target as { type?: string; name?: string; value?: string } | null;

    // Line selection navigates to the corresponding line landing page.
    if (target?.type === 'radio' && target.name === 'line') {
      const slug = (target.value ?? '').trim();
      if (slug) {
        router.push(`/lineas/${encodeURIComponent(slug)}`);
        return;
      }
      // "Todas" (empty) falls through to normal same-route filter apply.
    }

    if (shouldAutoApplyOnChange(target)) {
      applyForm(event.currentTarget);
    }
  }

  // Lets controlled filter widgets (e.g. the price slider) ignore intermediate
  // landings from their own in-flight push burst, just like uncontrolled inputs do.
  const isOwnFilterQuery = useCallback((query: string) => {
    const burstExpired =
      latestPushedQueryRef.current !== null &&
      Date.now() - burstStartedAtRef.current > FILTER_BURST_MAX_AGE_MS;
    return !burstExpired && pendingQueriesRef.current.has(query);
  }, []);

  return {
    formRef,
    applyForm,
    handleFormSubmit,
    handleFormChange,
    isOwnFilterQuery,
  };
}
