import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Numéro de version : 1.<nombre de publications>, lu dans l'historique git au moment du build.
// Adresse publique du site : sert aux balises de partage, au sitemap et au robots.txt.
// Quand beecook.fr sera branché, il suffira de mettre SITE_URL=https://beecook.fr/ dans le déploiement.
const SITE = (process.env.SITE_URL || 'https://baziventillateur.github.io/beecook/').replace(/\/?$/, '/')

// Pages publiques à faire connaître aux moteurs de recherche.
const PAGES_PUBLIQUES = ['', 'lancement/', 'livreur/', 'conditions/', 'confidentialite/', 'mentions-legales/']

function referencement() {
  return {
    name: 'beecook-referencement',
    // Avant le traitement de Vite, qui lirait « %SITE% » comme une adresse mal formée.
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replaceAll('%SITE%', SITE),
    },
    generateBundle() {
      const jour = new Date().toISOString().slice(0, 10)
      const urls = PAGES_PUBLIQUES.map((chemin) => `  <url><loc>${SITE}${chemin}</loc><lastmod>${jour}</lastmod></url>`).join('\n')
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n` })
      // Les liens de suivi de colis portent un jeton privé : ils ne doivent pas être indexés.
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\nDisallow: /*suivi=\n\nSitemap: ${SITE}sitemap.xml\n` })
    },
  }
}

function version() {
  try {
    const total = execSync('git rev-list --count HEAD', { encoding: 'utf-8' }).trim()
    return `1.${total}`
  } catch {
    return 'locale'
  }
}

// Pages en sous-dossier :
//  - lancement/ : utilise le manifeste de l'appli, un niveau au-dessus ;
//  - livreur/ : appli à part (son propre manifeste, ses icônes, son installation), dans public/livreur/.
// Dans les deux cas le service worker est enregistré à la main (lancement.jsx, livreur.jsx) avec le bon chemin.
function cheminsSousDossiers() {
  return {
    name: 'beecook-chemins-sous-dossiers',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const fichier = ctx.filename.replace(/\\/g, '/')
        if (fichier.includes('/lancement/')) {
          return html
            .replace('href="./manifest.webmanifest"', 'href="../manifest.webmanifest"')
            .replace(/<script id="vite-plugin-pwa:register-sw"[^>]*><\/script>/, '')
        }
        if (fichier.includes('/livreur/')) {
          return html.replace(/<script id="vite-plugin-pwa:register-sw"[^>]*><\/script>/, '')
        }
        return html
      },
    },
  }
}

export default defineConfig({
  // Chemins relatifs : l'appli marche sous baziventillateur.github.io/beecook/ comme sur un domaine à elle.
  base: './',
  define: { __VERSION__: JSON.stringify(version()) },
  // Trois pages : l'appli (index.html), la page de lancement (lancement/) et l'appli livreur (livreur/).
  build: {
    rollupOptions: {
      input: {
        appli: fileURLToPath(new URL('./index.html', import.meta.url)),
        lancement: fileURLToPath(new URL('./lancement/index.html', import.meta.url)),
        livreur: fileURLToPath(new URL('./livreur/index.html', import.meta.url)),
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['logo.png', 'favicon.png', 'apple-touch-icon.png', 'push-sw.js'],
      workbox: {
        // Réception des notifications push (fichier public/push-sw.js).
        importScripts: ['push-sw.js'],
        // La détection du visage (selfie du livreur) se télécharge seulement quand on en a besoin.
        globIgnores: ['**/face-api*.js', '**/modeles/**', '**/leaflet-src*.js'],
        // La page de lancement est une vraie page à part : le service worker ne doit pas la remplacer par l'appli.
        navigateFallbackDenylist: [/\/lancement\//, /\/livreur\//],
        // Hors ligne, seule l'adresse de l'appli est remplacée par l'appli : une adresse inconnue
        // va au serveur, qui répond par la page 404 (au lieu d'une page blanche).
        navigateFallbackAllowlist: [/^\/(beecook\/)?(index\.html)?$/],
        ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^p$/, /^c$/, /^onglet$/],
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
    cheminsSousDossiers(),
    referencement(),
  ],
})
