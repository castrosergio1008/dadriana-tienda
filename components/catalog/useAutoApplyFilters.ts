'use client';

import { useCallback, useEffect, useRef, type FormEvent, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  buildFilterHref,
  pesosFromCentsParam,
  shouldAutoApplyOnChange,
  type PlpFacets,
  type PlpRouteKey,
} from '@/lib/catalog-plp-shared';

/**
 * Auto-applies filter forms without submit buttons:
 * - checkboxes and radios apply immediately on change;
 * - price inputs apply on blur (only when changed) or Enter;
 * - uncontrolled inputs stay in sync with URL changes (chips, clear-all, back)
 *   via property updates instead of remounting, so focus is never lost.
 */
export function useAutoApplyFilters(
  route: PlpRouteKey,
  searchParamsString: string,
  facets: PlpFacets,
) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);

  const applyForm = useCallback(
    (form: HTMLFormElement | null) => {
      if (!form) return;
      router.push(buildFilterHref(route, new FormData(form)), { scroll: false });
    },
    [route, router],
  );

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;

    const lineValues = new Set(facets.lines.filter((o) => o.selected).map((o) => o.value));
    const usageValues = new Set(facets.usage.filter((o) => o.selected).map((o) => o.value));
    const skinValues = new Set(facets.skin.filter((o) => o.selected).map((o) => o.value));
    const sp = new URLSearchParams(searchParamsString);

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
      } else if (element.type === 'number' && document.activeElement !== element) {
        if (element.name === 'minPricePesos') {
          element.value = pesosFromCentsParam(sp, 'minPriceCents');
        } else if (element.name === 'maxPricePesos') {
          element.value = pesosFromCentsParam(sp, 'maxPriceCents');
        }
      }
    }
  }, [facets, searchParamsString]);

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
  }

  function handleFormChange(event: FormEvent<HTMLFormElement>) {
    if (shouldAutoApplyOnChange(event.target as { type?: string } | null)) {
      applyForm(event.currentTarget);
    }
  }

  function handlePriceBlur(event: FormEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    if (input.value !== input.defaultValue) {
      applyForm(input.form);
    }
  }

  function handlePriceKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    applyForm(event.currentTarget.form);
  }

  return {
    formRef,
    applyForm,
    handleFormSubmit,
    handleFormChange,
    handlePriceBlur,
    handlePriceKeyDown,
  };
}
