import { defineConfig, loadEnv } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { VitePWA } from 'vite-plugin-pwa'

// All browser API traffic uses the same Flask adapters in development and production.
// Development and production-build previews forward /api to Flask server-side.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '..', '');
  const proxy = {
    '/api': {
      target: env.VITE_API_PROXY_TARGET || env.VITE_API_BASE_URL || 'http://127.0.0.1:5050',
      changeOrigin: true,
    },
  };
  return {
    envDir: '..',
    plugins: [react(), babel({ presets: [reactCompilerPreset()] }), VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/*.png'],
      manifest: {
        name: 'HaaS Hub', short_name: 'HaaS Hub',
        description: 'Projects and shared hardware, available on the go.',
        id: '/', start_url: '/projects', scope: '/', display: 'standalone',
        theme_color: '#bf5700', background_color: '#f7f8fa',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api(?:\/|$)/, /^\/user-api(?:\/|$)/],
        cleanupOutdatedCaches: true,
        // API requests, including Users, are never handled by the service worker.
        runtimeCaching: [],
      },
    })],
    server: {
      allowedHosts: ['localhost'],
      proxy,
    },
    preview: { proxy },
  };
});
