import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { HeroSectionDivider } from '../../components/HeroSectionDivider';

const ROOT = process.cwd();

describe('HeroSectionDivider', () => {
  it('renders a decorative, group-driven light effect without client JS', () => {
    const markup = renderToStaticMarkup(React.createElement(HeroSectionDivider));

    const wrapperMatch = markup.match(/^<div aria-hidden="true" class="([^"]+)">/);
    expect(wrapperMatch).not.toBeNull();
    const wrapperClasses = (wrapperMatch?.[1] ?? '').split(' ');
    expect(wrapperClasses).toContain('group');
    expect(wrapperClasses).toContain('mx-auto');
    expect(wrapperClasses).toContain('max-w-[var(--content-max)]');

    expect(markup).toContain('group-hover:shadow-');
    expect(markup).toContain('group-hover:opacity-100');
    expect(markup).toContain('transition-shadow duration-300');
    expect(markup).toContain('transition-opacity duration-300');
    expect(markup).toContain('via-accent/40');
    expect(markup).toContain('via-accent-soft');
    expect(markup).toContain('<span class=');

    const source = readFileSync(
      join(ROOT, 'components/HeroSectionDivider.tsx'),
      'utf8',
    );
    expect(source).not.toContain("'use client'");
  });

  it('sits immediately before PrototypeHighlights as the first HomeStage child', () => {
    const pageSource = readFileSync(join(ROOT, 'app/page.tsx'), 'utf8');

    expect(pageSource).toContain(
      "import { HeroSectionDivider } from '@/components/HeroSectionDivider';",
    );

    const highlightsIndex = pageSource.indexOf('<PrototypeHighlights');
    expect(highlightsIndex).toBeGreaterThan(-1);

    const beforeHighlights = pageSource.slice(0, highlightsIndex);
    const dividerTag = '<HeroSectionDivider />';
    const dividerIndex = beforeHighlights.indexOf(dividerTag);
    expect(dividerIndex).toBeGreaterThan(beforeHighlights.indexOf('<HomeStage'));
    expect(beforeHighlights.slice(dividerIndex + dividerTag.length).trim()).toBe('');
  });
});
