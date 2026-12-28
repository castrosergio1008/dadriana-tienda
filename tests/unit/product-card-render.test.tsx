import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const imageProps: Array<Record<string, unknown>> = [];

vi.mock('next/image', () => ({
  default: (props: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean; fill?: boolean }) => {
    imageProps.push({ ...props });
    const htmlProps = { ...props };
    delete (htmlProps as { priority?: boolean }).priority;
    delete (htmlProps as { fill?: boolean }).fill;
    return React.createElement('img', htmlProps);
  },
}));

import { ProductCard } from '../../components/ProductCard';

const product = {
  slug: 'crema-facial',
  name: 'Crema facial',
  brand: "D'Adriana",
  image: '/images/crema.jpg',
  priceLabel: '$ 45.000',
  availability: 'available' as const,
};

describe('ProductCard (render)', () => {
  it('shows the decorative bag button by default (backward compatible)', () => {
    imageProps.length = 0;
    const html = renderToStaticMarkup(<ProductCard product={product} showPrice />);
    expect(html).toContain('Agregar a mi bolsa');
  });

  it('hides the decorative bag button when showBagButton is false', () => {
    imageProps.length = 0;
    const html = renderToStaticMarkup(
      <ProductCard product={product} showPrice showBagButton={false} />,
    );
    expect(html).not.toContain('Agregar a mi bolsa');
    expect(html).toContain('Crema facial');
  });

  it('passes priority to the cover image when requested', () => {
    imageProps.length = 0;
    renderToStaticMarkup(<ProductCard product={product} showPrice priority />);
    const cover = imageProps.find((p) => p.src === '/images/crema.jpg');
    expect(cover).toBeDefined();
    expect(cover?.priority).toBe(true);
  });
});
