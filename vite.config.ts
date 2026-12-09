import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { CONFIG } from './constants';

import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    return {
      server: {
        port: Number(env.SERVER_PORT || CONFIG.server.defaultPort),
        host: CONFIG.server.host,
        watch: {
          ignored: ['**/rooms_persistence.json'],
        },
      },
      plugins: [
        react(),
        tailwindcss(),
        VitePWA({
          registerType: 'autoUpdate',
          includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'masked-icon.svg'],
          manifest: {
            name: 'Trido — AI Smartboard Classroom',
            short_name: 'Trido',
            description: 'Voice-driven AI smartboard for inclusive classrooms — cloud or fully offline.',
            theme_color: '#1550aa',
            background_color: '#e4e3e0',
            start_url: '/?app=true',
            display: 'standalone',
            icons: [
              {
                src: 'pwa-192x192.png',
                sizes: '192x192',
                type: 'image/png'
              },
              {
                src: 'pwa-512x512.png',
                sizes: '512x512',
                type: 'image/png'
              },
              {
                src: 'pwa-512x512.png',
                sizes: '512x512',
                type: 'image/png',
                purpose: 'any maskable'
              }
            ]
          },
          workbox: {
            skipWaiting: true,
            clientsClaim: true,
            cleanupOutdatedCaches: true,
            maximumFileSizeToCacheInBytes: 7 * 1024 * 1024,
            // The page itself is not precached: it always comes from the network (NetworkFirst below),
            // so a new deploy shows on the next visit instead of one visit later. Hashed assets stay precached.
            globPatterns: ['**/*.{js,css,ico,png,svg,woff2}'],
            navigateFallback: null,
            // Agent sites load /bridge/action-bridge.html in a hidden frame: never answer it with the app shell.
            navigateFallbackDenylist: [/^\/bridge\//, /^\/api\//, /^\/\.well-known\//],
            runtimeCaching: [
              {
                urlPattern: ({ request }) => request.mode === 'navigate',
                handler: 'NetworkFirst',
                options: { cacheName: 'trido-pages', networkTimeoutSeconds: 4, cacheableResponse: { statuses: [200] } },
              },
              {
                urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
                handler: 'CacheFirst',
                options: {
                  cacheName: 'google-fonts-cache',
                  expiration: {
                    maxEntries: 10,
                    maxAgeSeconds: 60 * 60 * 24 * 365 // <== 365 days
                  },
                  cacheableResponse: {
                    statuses: [0, 200]
                  }
                }
              }
            ]
          }
        })
      ],
      // NOTE: GEMINI_API_KEY must NOT be exposed to the frontend bundle.
      // All AI calls are proxied through the Express backend (/api/ai/*).
      // Only non-sensitive build-time flags go here.
      define: {
        __APP_VERSION__: JSON.stringify(process.env.npm_package_version || '1.0.0'),
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
