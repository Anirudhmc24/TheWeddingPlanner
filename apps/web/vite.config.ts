import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import type { Plugin } from 'vite';
import { isIosDevice, manifestHref } from './src/app/pwa/manifest';

/**
 * vite-plugin-pwa writes a static link to the planner manifest into index.html. Guests must never be
 * offered that app, so the link is replaced by a script that picks the manifest for the page's path
 * while the document is still being parsed.
 */
function manifestByRoute(): Plugin {
  const script = `(function(){var ios=(${isIosDevice.toString()})(navigator.userAgent,navigator.platform,navigator.maxTouchPoints);var href=(${manifestHref.toString()})(location.pathname,ios);if(href){var l=document.createElement('link');l.rel='manifest';l.setAttribute('href',href);document.head.appendChild(l);}})();`;
  return {
    name: 'wh-manifest-by-route',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const stripped = html.replace(/<link rel="manifest"[^>]*>/, '');
        if (stripped === html) throw new Error('expected vite-plugin-pwa to have injected a manifest link');
        return stripped.replace('</head>', `<script>${script}</script></head>`);
      },
    },
  };
}

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // injectManifest: our own src/sw.ts must handle the Web Share Target POST
      // and Web Push, which a generated service worker cannot.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2}'],
        // Precache upright Latin and Latin Extended (₹), plus Latin italic for the tagline and the "&".
        globIgnores: ['**/*-{vietnamese,cyrillic-ext}-*.woff2', '**/fraunces-latin-ext-wght-italic-*.woff2'],
      },
      devOptions: { enabled: false, type: 'module' },
      manifest: {
        id: '/',
        name: 'Wedding HQ',
        short_name: 'Wedding HQ',
        description: 'Planning cockpit and guest concierge',
        start_url: '/hq',
        scope: '/',
        display: 'standalone',
        background_color: '#0f172a',
        theme_color: '#0f172a',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
        // Android Web Share Target: WhatsApp → Share → Wedding HQ
        share_target: {
          action: '/share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            title: 'title',
            text: 'text',
            url: 'url',
            files: [{ name: 'files', accept: ['image/*', 'application/pdf', 'text/plain'] }],
          },
        },
      },
    }),
    manifestByRoute(),
  ],
});
