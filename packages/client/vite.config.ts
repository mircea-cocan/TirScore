import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Client Vite + React, configuré en PWA (§3).
 *
 * Le build est fait sur le poste de développement ; seuls les fichiers statiques produits partent
 * sur le Pi (§7). En développement, l'API est atteinte par proxy pour rester sur une seule origine.
 */
export default defineConfig({
  // `npm run dev` lance le serveur et le client en parallèle : si Vite efface l'écran, il emporte
  // les journaux de Fastify avec lui. Le nettoyage passe aussi mal sur les consoles Windows qui
  // n'interprètent pas les séquences ANSI.
  clearScreen: false,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // Le réseau du club est fermé : rien à précharger depuis Internet.
      workbox: {
        // `wasm` n'est pas optionnel : c'est le moteur SQLite de l'application autonome. Sans lui
        // dans le précache, l'application s'installe, puis refuse de démarrer loin du club — le
        // seul endroit où elle sert.
        globPatterns: ['**/*.{js,css,html,svg,woff2,wasm}'],
        // L'API n'est jamais servie depuis le cache : les scores doivent être frais.
        navigateFallbackDenylist: [/^\/api\//],
      },
      manifest: {
        name: 'TirScore',
        short_name: 'TirScore',
        description: 'Saisie et classements des matchs de tir',
        lang: 'fr',
        start_url: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#101418',
        theme_color: '#101418',
        icons: [
          { src: 'icone-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icone-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icone-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: {
      // Le moteur de score et le noyau sont consommés depuis les sources : typage et HMR immédiats.
      '@tirscore/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)),
      '@tirscore/noyau': fileURLToPath(new URL('../noyau/src/index.ts', import.meta.url)),
    },
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
