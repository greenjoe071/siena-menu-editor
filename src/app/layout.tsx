import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Siena Menu Editor',
  // Private staff tool: never list in search results (Dec 2026).
  robots: { index: false, follow: false, nocache: true },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
