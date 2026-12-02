import { ReactNode } from 'react';

export const metadata = { title: 'Print' };

/** Print pages have no app shell; they render on white paper in every theme. */
export default function PrintLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-screen bg-white text-black [color-scheme:light]">{children}</div>;
}
