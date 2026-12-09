import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';

// `base` permite publicar no GitHub Pages em /LM-Notes/ (etapa 4).
export default defineConfig({
  base: process.env.VITE_BASE ?? '/',
  plugins: [
    svelte(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'LM Notes',
        short_name: 'LM Notes',
        description: 'Notas em Markdown salvas no seu Google Drive',
        theme_color: '#1f2937',
        background_color: '#111827',
        display: 'standalone',
        lang: 'pt-BR',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }]
      }
    })
  ]
});
