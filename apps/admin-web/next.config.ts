import type { NextConfig } from 'next';

const API_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
const API_PUBLIC = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''),
  "style-src 'self' 'unsafe-inline'",
  // Thumbnails come only from the provider allowlist.
  "img-src 'self' data: https://i.ytimg.com https://img.youtube.com",
  // Empty NEXT_PUBLIC_API_URL = API on the same origin (gateway or reverse proxy): 'self' covers http and ws.
  API_PUBLIC ? `connect-src 'self' ${API_PUBLIC} ${API_PUBLIC.replace(/^http/, 'ws')}` : "connect-src 'self'",
  // Preview player: official YouTube embed only.
  'frame-src https://www.youtube-nocookie.com https://www.youtube.com',
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@screencast/shared-types', '@screencast/provider-adapters'],
  // REST calls are proxied same-origin so the httpOnly refresh cookie stays first-party.
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API_URL}/api/v1/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
        ],
      },
    ];
  },
};
export default nextConfig;
