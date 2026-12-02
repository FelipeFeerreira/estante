import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  // outDir: docs — o GitHub Pages publica a partir de docs/; emptyOutDir falso preserva as provas
  build: { target: 'es2022', outDir: 'docs', emptyOutDir: false },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icone.svg'],
      workbox: {
        // inclui os recursos do PDF.js (wasm, fontes, cmaps) para ler offline depois da primeira visita
        globPatterns: ['**/*.{js,css,html,svg,png,mjs,wasm,bcmap,pfb,ttf,icc}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
      },
      manifest: {
        name: 'Estante',
        short_name: 'Estante',
        description: 'Leia seus PDFs e anote por capítulo e por trecho.',
        lang: 'pt-BR',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: '#14110f',
        theme_color: '#14110f',
        icons: [
          { src: 'icone-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icone-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icone-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
