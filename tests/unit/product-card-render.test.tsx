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

  it('renders only brand, name, price and bag button as information', () => {
    imageProps.length = 0;
    const html = renderToStaticMarkup(
      <ProductCard
        product={{
          ...product,
          brand: 'Marca Demo',
          benefit: 'Hidratacion profunda',
          size: '400 ml',
          presentationLabel: '400 ml',
          skinTypeLabel: 'Piel seca',
          ratingAverage: 4.8,
          ratingCount: 12,
          badge: 'sale',
          compareAtPrice: '$ 55.000',
        }}
        showPrice
      />,
    );

    expect(html).toContain('Marca Demo');
    expect(html).toContain('Crema facial');
    expect(html).toContain('$ 45.000');
    expect(html).toContain('$ 55.000');
    expect(html).toContain('Agregar a mi bolsa');

    expect(html).not.toContain('Hidratacion profunda');
    expect(html).not.toContain('400 ml');
    expect(html).not.toContain('Piel seca');
    expect(html).not.toContain('4,8');
    expect(html).not.toContain('Oferta');
    expect(html).not.toContain('Disponible');
  });
});
