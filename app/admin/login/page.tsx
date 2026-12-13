import type { Metadata } from 'next';

import { validateReturnTo } from '@/lib/admin-auth';
import { LoginForm } from './LoginForm';

export const metadata: Metadata = {
  title: "Acceso admin · D'Adriana Tienda",
  robots: { index: false, follow: false },
};

type LoginPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const rawReturnTo = typeof params.return_to === 'string' ? params.return_to : undefined;

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-5 py-10 text-ink">
      <LoginForm returnTo={validateReturnTo(rawReturnTo)} />
    </div>
  );
}
