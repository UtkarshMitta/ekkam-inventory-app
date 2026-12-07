import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Served from a sub-path on GitHub Pages (e.g. /ekkam-inventory-app/); '/' everywhere else.
const base = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['brand/*.png', 'fonts/*.ttf'],
      workbox: {
        // Cache the app shell, logo and PDF fonts so quotes work with no network.
        globPatterns: ['**/*.{js,css,html,png,svg,ttf,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
      manifest: {
        name: 'Ekkam',
        short_name: 'Ekkam',
        description: 'Ekkam sales quotations and inventory',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        display: 'standalone',
        id: '.',
        start_url: '.',
        scope: '.',
        orientation: 'portrait',
        icons: [
          { src: 'brand/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'brand/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: {
    environment: 'node',
  },
});
