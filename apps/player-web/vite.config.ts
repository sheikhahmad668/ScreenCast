import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Served under /player in every environment (see infrastructure/docker/nginx.conf).
export default defineConfig({
  base: '/player/',
  plugins: [react()],
  server: { port: 5173 },
  build: { target: 'es2019', sourcemap: true },
  test: { environment: 'jsdom' },
} as never);
