import { defineConfig } from 'vite';

const collector = 'http://127.0.0.1:8000';

export default defineConfig({
  server: {
    proxy: {
      '/stream': collector,
      '/events': collector,
      '/healthz': collector,
    },
  },
});
