'use client';

import { useRef, useState } from 'react';

export type ProductInfoTab = {
  id: 'benefits' | 'description' | 'instructions' | 'ingredients' | 'precautions';
  label: string;
  kind: 'list' | 'text' | 'note';
  items?: string[];
  text?: string;
};

type ProductInfoTabsProps = {
  tabs: ProductInfoTab[];
};

export function ProductInfoTabs({ tabs }: ProductInfoTabsProps) {
  const [activeId, setActiveId] = useState<ProductInfoTab['id'] | null>(
    tabs[0]?.id ?? null,
  );
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  if (tabs.length === 0 || activeId === null) return null;

  const activeIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === activeId),
  );
  const activeTab = tabs[activeIndex] ?? tabs[0];

  const moveFocus = (nextIndex: number) => {
    const nextTab = tabs[nextIndex];
    if (!nextTab) return;
    setActiveId(nextTab.id);
    tabRefs.current[nextIndex]?.focus();
  };

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      moveFocus((index + 1) % tabs.length);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      moveFocus((index - 1 + tabs.length) % tabs.length);
    } else if (event.key === 'Home') {
      event.preventDefault();
      moveFocus(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      moveFocus(tabs.length - 1);
    }
  };

  return (
    <section aria-labelledby="product-info-title" className="mt-12 grid gap-5">
      <h2
        id="product-info-title"
        className="font-[family-name:var(--font-serif)] text-2xl text-ink"
      >
        Detalles del producto
      </h2>

      <div
        role="tablist"
        aria-label="Información del producto"
        className="flex gap-2 overflow-x-auto border-b border-surface-alt pb-px"
      >
        {tabs.map((tab, index) => {
          const isActive = tab.id === activeTab.id;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                tabRefs.current[index] = node;
              }}
              id={`product-tab-${tab.id}`}
              role="tab"
              type="button"
              aria-selected={isActive}
              aria-controls={`product-tabpanel-${tab.id}`}
              tabIndex={isActive ? 0 : -1}
              onClick={() => setActiveId(tab.id)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
              className={[
                'shrink-0 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-semibold transition-colors duration-200',
                isActive
                  ? 'border-primary text-primary'
                  : 'border-transparent text-ink/70 hover:text-ink',
              ].join(' ')}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div
        key={activeTab.id}
        id={`product-tabpanel-${activeTab.id}`}
        role="tabpanel"
        aria-labelledby={`product-tab-${activeTab.id}`}
        tabIndex={0}
        className="rounded-card border border-surface-alt bg-white p-5 shadow-soft md:p-6"
      >
        {activeTab.kind === 'list' && activeTab.items ? (
          <ul className="grid list-none gap-3 sm:grid-cols-2">
            {activeTab.items.map((item) => (
              <li key={item} className="flex items-start gap-3 text-sm text-ink">
                <span
                  aria-hidden="true"
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ) : null}

        {activeTab.kind === 'text' && activeTab.text ? (
          <p className="max-w-prose whitespace-pre-line text-ink">{activeTab.text}</p>
        ) : null}

        {activeTab.kind === 'note' && activeTab.text ? (
          <div className="grid gap-3">
            <p className="text-sm font-medium text-primary">
              Ten en cuenta estas recomendaciones antes de usar el producto.
            </p>
            <p className="max-w-prose whitespace-pre-line text-ink">{activeTab.text}</p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
