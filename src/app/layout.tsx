import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Inter } from 'next/font/google';
import localFont from 'next/font/local';
import { BottomNav } from '@/components/BottomNav';
import { AuthGuard } from '@/components/AuthGuard';
import { LayoutWrapper } from '@/components/LayoutWrapper';
import { Beds24RateLimitBanner } from '@/components/Beds24RateLimitBanner';
import { Avisos } from '@/components/Avisos';

const inter = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-inter' });

// Letra de los títulos: la misma de la tarjeta de visita del hotel (22 KB, servida por la propia web)
const cormorant = localFont({
  src: './fonts/cormorant-garamond-latin-700-normal.woff2',
  weight: '700',
  display: 'swap',
  variable: '--font-cormorant',
});

export const metadata: Metadata = {
  title: 'Jaroje OS',
  description: 'Gestión de Condominios Jaroje',
  manifest: '/manifest.json',
  appleWebApp: { title: 'Jaroje OS', statusBarStyle: 'default' },
  other: { 'apple-mobile-web-app-capable': 'yes' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  themeColor: '#faf7f1',
  // El teclado no cambia el tamaño de la página en Android: así no saltan la barra de abajo ni las ventanas
  interactiveWidget: 'resizes-visual',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={`antialiased ${inter.variable} ${cormorant.variable}`}>
      <body className="bg-app text-zinc-900 min-h-screen flex flex-col selection:bg-amber-200 overscroll-none">
        <AuthGuard>
          <Beds24RateLimitBanner />
          <LayoutWrapper>
            {children}
          </LayoutWrapper>
          <BottomNav />
        </AuthGuard>
        <Avisos />
      </body>
    </html>
  );
}
