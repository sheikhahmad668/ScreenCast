import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Providers } from '@/components/providers';
import { themeScript } from '@/components/theme-toggle';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'),
  title: { default: 'ScreenCast Global Pro: One Dashboard. Thousands of Screens. Global Control.', template: '%s · ScreenCast Global Pro' },
  description: 'Cloud platform to pair authorized display screens anywhere in the world and remotely start official online video playback, with real device-confirmed status.',
  keywords: ['digital signage', 'remote screen management', 'video broadcasting', 'kiosk', 'display network'],
  openGraph: { title: 'ScreenCast Global Pro', description: 'One Dashboard. Thousands of Screens. Global Control.', type: 'website' },
  robots: { index: true, follow: true },
};
export const viewport: Viewport = { themeColor: '#080D19', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-brand focus:px-4 focus:py-2 focus:text-white">Skip to content</a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
