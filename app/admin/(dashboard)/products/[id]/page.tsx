import { ProductForm } from './ProductForm';
import { ReviewsModeration } from '../../reviews/ReviewsModeration';

export default async function AdminProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <div className="grid gap-10">
      <ProductForm id={id} />
      <ReviewsModeration
        productId={id}
        initialStatus="PENDING"
        showStatusFilter={false}
        limit={5}
        title="Opiniones del producto"
      />
    </div>
  );
}
