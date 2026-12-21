import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { HeroCopy } from '../../components/Hero';

type HeroFixture = {
  headline: string;
  body: string;
  primaryCta: { label: string; href: string };
};

const heroFixture: HeroFixture = {
  headline: 'Tu belleza, nuestra inspiración.',
  body: 'Descubre productos para cuidar tu piel y cabello con la calidad que mereces.',
  primaryCta: {
    label: 'Explorar catálogo completo',
    href: '#categories-title',
  },
};

describe('HeroCopy CTA alignment', () => {
  it('places the eyebrow and CTA in the same responsive row and keeps a single hero action', () => {
    const markup = renderToStaticMarkup(
      React.createElement(HeroCopy, {
        hero: heroFixture as Parameters<typeof HeroCopy>[0]['hero'],
      }),
    );

    const rowMatch = markup.match(
      /<div class="[^"]*sm:flex-row[^"]*sm:items-center[^"]*">([\s\S]*?)<\/div>/,
    );
    expect(rowMatch).not.toBeNull();

    const rowMarkup = rowMatch?.[1] ?? '';
    const eyebrowIndex = rowMarkup.indexOf('Belleza y cuidado personal');
    const ctaIndex = rowMarkup.indexOf('Explorar catálogo completo');

    expect(eyebrowIndex).toBeGreaterThan(-1);
    expect(ctaIndex).toBeGreaterThan(-1);
    expect(eyebrowIndex).toBeLessThan(ctaIndex);

    const anchorMatches = markup.match(/<a\b/g) ?? [];
    expect(anchorMatches).toHaveLength(1);
    expect(markup).toContain('href="#categories-title"');
    expect(markup).toContain('>Explorar catálogo completo</a>');

    const h1Matches = markup.match(/<h1\b/g) ?? [];
    expect(h1Matches).toHaveLength(1);
    expect(markup).toContain('>Tu belleza, nuestra inspiración.</h1>');

    expect(markup).toContain('aria-hidden="true"');
  });
});
