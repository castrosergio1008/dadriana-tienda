import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { AdminShell } from './AdminShell';

export const metadata: Metadata = {
  title: "Administración · D'Adriana Tienda",
  robots: { index: false, follow: false },
};

export default function AdminDashboardLayout({ children }: { children: ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}
