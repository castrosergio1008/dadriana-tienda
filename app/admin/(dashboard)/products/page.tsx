import { ProductsList } from './ProductsList';

export default async function AdminProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ line?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawLine = Array.isArray(params.line) ? params.line[0] : params.line;
  return <ProductsList initialLine={rawLine ?? ''} />;
}
