import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'node:child_process'

// Numéro de version : 1.<nombre de publications>, lu dans l'historique git au moment du build.
function version() {
  try {
    const total = execSync('git rev-list --count HEAD', { encoding: 'utf-8' }).trim()
    return `1.${total}`
  } catch {
    return 'locale'
  }
}

export default defineConfig({
  // Chemins relatifs : l'appli marche sous baziventillateur.github.io/beecook/ comme sur un domaine à elle.
  base: './',
  define: { __VERSION__: JSON.stringify(version()) },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['logo.png', 'favicon.png', 'apple-touch-icon.png', 'push-sw.js'],
      workbox: {
        // Réception des notifications push (fichier public/push-sw.js).
        importScripts: ['push-sw.js'],
        // Les photos des plats sont gardées dans le cache du téléphone : elles ne sont téléchargées qu'une fois.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.includes('/storage/v1/object/public/beecook-plats/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'beecook-photos',
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      manifest: {
        name: 'BeeCook — plats faits maison',
        short_name: 'BeeCook',
        description: 'Des plats faits maison, préparés par des cuisinières près de chez toi.',
        lang: 'fr',
        theme_color: '#FFD84D',
        background_color: '#FFFBEF',
        display: 'standalone',
        start_url: './',
        scope: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
