import type { Metadata } from 'next';

import { ReviewsModeration } from './ReviewsModeration';

export const metadata: Metadata = {
  title: "Opiniones · Administración | D'Adriana Tienda",
};

type AdminReviewsPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function AdminReviewsPage({ searchParams }: AdminReviewsPageProps) {
  const raw = await searchParams;
  const productId = typeof raw.productId === 'string' ? raw.productId : undefined;
  const status = typeof raw.status === 'string' ? raw.status : 'PENDING';

  return <ReviewsModeration initialStatus={status} productId={productId} />;
}
