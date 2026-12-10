import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
export default defineConfig({
  plugins: [svelte()],
  envDir: '/dev/null',
  server: {
    port: 8966,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:8969', '/assets': 'http://127.0.0.1:8969' },
  },
  preview: { port: 8966, strictPort: true },
  build: {
    assetsDir: 'ui',
    reportCompressedSize: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/three/build/')) return 'three'
        },
      },
    },
  },
})
