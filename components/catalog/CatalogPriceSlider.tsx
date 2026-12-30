'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  clampMaxPesos,
  clampMinPesos,
  formatCopPesos,
  getPriceRangeFromSearchParams,
  getPriceSliderDomain,
  priceRangeToPesoFormValues,
  type PriceBoundsCents,
  type PriceRangePesos,
  type PriceSliderDomain,
} from '@/lib/catalog-price-range';
import { shouldAutoApplyOnChange } from '@/lib/catalog-plp-shared';

type CatalogPriceSliderProps = {
  searchParamsString: string;
  minBoundCents: number | null;
  maxBoundCents: number | null;
  onCommit: () => void;
  isOwnFilterQuery?: (searchParamsString: string) => boolean;
};

const KEYBOARD_COMMIT_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);
const THUMB_SIZE_PX = 20;
const KEYBOARD_COMMIT_DEBOUNCE_MS = 200;

function rangeKey(
  range: PriceRangePesos,
  domain: PriceSliderDomain,
  bounds: PriceBoundsCents,
): string {
  const values = priceRangeToPesoFormValues(range, domain, bounds);
  return `${values.minPricePesos}|${values.maxPricePesos}`;
}

export function CatalogPriceSlider({
  searchParamsString,
  minBoundCents,
  maxBoundCents,
  onCommit,
  isOwnFilterQuery,
}: CatalogPriceSliderProps) {
  const bounds = useMemo<PriceBoundsCents>(
    () => ({ minBoundCents, maxBoundCents }),
    [minBoundCents, maxBoundCents],
  );
  const domain = useMemo(
    () => getPriceSliderDomain(minBoundCents, maxBoundCents, searchParamsString),
    [minBoundCents, maxBoundCents, searchParamsString],
  );

  const [range, setRange] = useState<PriceRangePesos>(() =>
    getPriceRangeFromSearchParams(searchParamsString, domain),
  );
  const [activeThumb, setActiveThumb] = useState<'min' | 'max' | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const minRangeRef = useRef<HTMLInputElement>(null);
  const maxRangeRef = useRef<HTMLInputElement>(null);
  const minHiddenRef = useRef<HTMLInputElement>(null);
  const maxHiddenRef = useRef<HTMLInputElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const valuesRef = useRef<PriceRangePesos>(range);
  const committedKeyRef = useRef<string>(rangeKey(range, domain, bounds));
  const draggingRef = useRef(false);
  const trackDragRef = useRef<{ pointerId: number } | null>(null);
  const trackStartRangeRef = useRef<PriceRangePesos>(range);
  const keyboardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCommitRef = useRef(onCommit);

  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  const pesoFormValues = priceRangeToPesoFormValues(range, domain, bounds);

  const clearPendingKeyboardCommit = useCallback(() => {
    if (keyboardTimerRef.current !== null) {
      clearTimeout(keyboardTimerRef.current);
      keyboardTimerRef.current = null;
    }
  }, []);

  const applyRangeUpdate = useCallback(
    (next: PriceRangePesos) => {
      valuesRef.current = next;
      setRange(next);
      const values = priceRangeToPesoFormValues(next, domain, bounds);
      // Write hidden inputs in the same tick so FormData is fresh on release.
      if (minHiddenRef.current) minHiddenRef.current.value = values.minPricePesos;
      if (maxHiddenRef.current) maxHiddenRef.current.value = values.maxPricePesos;
    },
    [domain, bounds],
  );

  const commitRange = useCallback(() => {
    const next = valuesRef.current;
    const key = rangeKey(next, domain, bounds);
    if (key === committedKeyRef.current) return;
    committedKeyRef.current = key;
    const values = priceRangeToPesoFormValues(next, domain, bounds);
    if (minHiddenRef.current) minHiddenRef.current.value = values.minPricePesos;
    if (maxHiddenRef.current) maxHiddenRef.current.value = values.maxPricePesos;
    onCommitRef.current();
  }, [domain, bounds]);

  // Capture pointer release/cancel on `window` so releasing outside still resolves.
  useEffect(() => {
    const handleWindowPointerUp = () => {
      if (!draggingRef.current) return;
      trackDragRef.current = null;
      draggingRef.current = false;
      commitRange();
    };
    const handleWindowPointerCancel = () => {
      if (!draggingRef.current) return;
      const wasTrackDrag = trackDragRef.current !== null;
      trackDragRef.current = null;
      draggingRef.current = false;
      // A cancelled track touch is usually a vertical page scroll: never filter.
      if (wasTrackDrag) applyRangeUpdate(trackStartRangeRef.current);
    };

    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerCancel);
    return () => {
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerCancel);
      if (keyboardTimerRef.current !== null) {
        clearTimeout(keyboardTimerRef.current);
        keyboardTimerRef.current = null;
      }
    };
  }, [commitRange, applyRangeUpdate]);

  // Another filter control committing the form already includes our latest
  // hidden values: drop any pending keyboard timer so it never double-pushes.
  useEffect(() => {
    const form = rootRef.current?.closest('form');
    if (!form) return;
    const handleOtherFilterChange = (event: Event) => {
      const target = event.target as { type?: string } | null;
      if (!shouldAutoApplyOnChange(target)) return;
      clearPendingKeyboardCommit();
      committedKeyRef.current = rangeKey(valuesRef.current, domain, bounds);
    };
    form.addEventListener('change', handleOtherFilterChange);
    return () => form.removeEventListener('change', handleOtherFilterChange);
  }, [bounds, clearPendingKeyboardCommit, domain]);

  // External URL/bounds changes (chips, clear-all, Back/Forward) restore the handles,
  // while intermediate landings from our own push burst leave the local state intact.
  useEffect(() => {
    clearPendingKeyboardCommit();
    if (draggingRef.current) return;
    if (isOwnFilterQuery?.(searchParamsString)) {
      committedKeyRef.current = rangeKey(valuesRef.current, domain, bounds);
      return;
    }
    const next = getPriceRangeFromSearchParams(searchParamsString, domain);
    applyRangeUpdate(next);
    committedKeyRef.current = rangeKey(next, domain, bounds);
  }, [searchParamsString, domain, bounds, applyRangeUpdate, clearPendingKeyboardCommit, isOwnFilterQuery]);

  const handleMinChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = clampMinPesos(
      Number(event.currentTarget.value),
      valuesRef.current.maxPesos,
      domain,
    );
    applyRangeUpdate({ minPesos: next, maxPesos: valuesRef.current.maxPesos });
  };

  const handleMaxChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = clampMaxPesos(
      Number(event.currentTarget.value),
      valuesRef.current.minPesos,
      domain,
    );
    applyRangeUpdate({ minPesos: valuesRef.current.minPesos, maxPesos: next });
  };

  const handleKeyUp = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!KEYBOARD_COMMIT_KEYS.has(event.key)) return;
    // Coalesce rapid arrow presses into one navigation and one history entry.
    clearPendingKeyboardCommit();
    keyboardTimerRef.current = setTimeout(() => {
      keyboardTimerRef.current = null;
      commitRange();
    }, KEYBOARD_COMMIT_DEBOUNCE_MS);
  };

  const computeTrackRange = useCallback(
    (clientX: number): { next: PriceRangePesos; isMin: boolean } | null => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= THUMB_SIZE_PX) return null;

      const thumbHalf = THUMB_SIZE_PX / 2;
      const ratio = Math.min(
        1,
        Math.max(0, (clientX - rect.left - thumbHalf) / (rect.width - THUMB_SIZE_PX)),
      );
      const clicked = domain.minPesos + ratio * (domain.maxPesos - domain.minPesos);
      const current = valuesRef.current;
      const isMin = Math.abs(clicked - current.minPesos) <= Math.abs(clicked - current.maxPesos);
      const next = isMin
        ? {
            minPesos: clampMinPesos(clicked, current.maxPesos, domain),
            maxPesos: current.maxPesos,
          }
        : {
            minPesos: current.minPesos,
            maxPesos: clampMaxPesos(clicked, current.minPesos, domain),
          };
      return { next, isMin };
    },
    [domain],
  );

  // Track gestures update preview on down/move, commit only on release, and roll
  // back on pointercancel (e.g. a vertical touch scroll starting on the track).
  const handleTrackPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const computed = computeTrackRange(event.clientX);
    if (!computed) return;
    event.preventDefault();
    clearPendingKeyboardCommit();
    trackStartRangeRef.current = valuesRef.current;
    trackDragRef.current = { pointerId: event.pointerId };
    draggingRef.current = true;
    setActiveThumb(computed.isMin ? 'min' : 'max');
    event.currentTarget.setPointerCapture(event.pointerId);
    applyRangeUpdate(computed.next);
  };

  const handleTrackPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const active = trackDragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const computed = computeTrackRange(event.clientX);
    if (computed) applyRangeUpdate(computed.next);
  };

  const span = domain.maxPesos - domain.minPesos;
  const minPct = span > 0 ? Math.min(100, Math.max(0, ((range.minPesos - domain.minPesos) / span) * 100)) : 0;
  const maxPct = span > 0 ? Math.min(100, Math.max(0, ((range.maxPesos - domain.minPesos) / span) * 100)) : 100;

  return (
    <div ref={rootRef} className="price-range mt-3">
      <input
        ref={minHiddenRef}
        type="hidden"
        name="minPricePesos"
        value={pesoFormValues.minPricePesos}
        readOnly
      />
      <input
        ref={maxHiddenRef}
        type="hidden"
        name="maxPricePesos"
        value={pesoFormValues.maxPricePesos}
        readOnly
      />

      <div className="flex justify-between gap-3 text-xs text-ink/70">
        <div className="flex flex-col">
          <span>Mínimo</span>
          <span className="font-semibold text-ink">{formatCopPesos(range.minPesos)}</span>
        </div>
        <div className="flex flex-col text-right">
          <span>Máximo</span>
          <span className="font-semibold text-ink">{formatCopPesos(range.maxPesos)}</span>
        </div>
      </div>

      <div ref={trackRef} className="price-range__track-area">
        <div className="price-range__track" />
        <div
          className="price-range__fill"
          style={{
            // Match native thumb centers, which stay half a thumb inside each edge.
            left: `calc(${minPct}% + ${THUMB_SIZE_PX / 2 - (minPct / 100) * THUMB_SIZE_PX}px)`,
            right: `calc(${100 - maxPct}% + ${(maxPct / 100) * THUMB_SIZE_PX - THUMB_SIZE_PX / 2}px)`,
          }}
        />
        <div
          aria-hidden="true"
          className="price-range__track-hit"
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
        />
        <input
          ref={minRangeRef}
          type="range"
          min={domain.minPesos}
          max={domain.maxPesos}
          step={domain.step}
          value={range.minPesos}
          aria-label="Precio mínimo"
          aria-valuetext={formatCopPesos(range.minPesos)}
          data-testid="price-min-range"
          className="price-range__input"
          style={{ zIndex: activeThumb === 'min' ? 30 : 20 }}
          onChange={handleMinChange}
          onPointerDown={() => {
            clearPendingKeyboardCommit();
            trackDragRef.current = null;
            draggingRef.current = true;
            setActiveThumb('min');
          }}
          onFocus={() => setActiveThumb('min')}
          onKeyUp={handleKeyUp}
          onBlur={() => setActiveThumb(null)}
        />
        <input
          ref={maxRangeRef}
          type="range"
          min={domain.minPesos}
          max={domain.maxPesos}
          step={domain.step}
          value={range.maxPesos}
          aria-label="Precio máximo"
          aria-valuetext={formatCopPesos(range.maxPesos)}
          data-testid="price-max-range"
          className="price-range__input"
          style={{ zIndex: activeThumb === 'max' ? 30 : 20 }}
          onChange={handleMaxChange}
          onPointerDown={() => {
            clearPendingKeyboardCommit();
            trackDragRef.current = null;
            draggingRef.current = true;
            setActiveThumb('max');
          }}
          onFocus={() => setActiveThumb('max')}
          onKeyUp={handleKeyUp}
          onBlur={() => setActiveThumb(null)}
        />
      </div>
    </div>
  );
}
