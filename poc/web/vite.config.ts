import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const collector = loadEnv(mode, false, 'AGENT_OFFICE_DEV_').AGENT_OFFICE_DEV_COLLECTOR_URL ??
    loadEnv(mode, '.', 'AGENT_OFFICE_DEV_').AGENT_OFFICE_DEV_COLLECTOR_URL ?? 'http://127.0.0.1:8000';

  return {
    server: {
      proxy: {
        '^/admin/?(?:\\?|$)': {
          target: collector,
          rewrite: () => '/admin',
          async bypass(req) {
            if (req.method !== 'GET' && req.method !== 'HEAD') return;
            const token = req.headers['x-admin-token'];
            const check = await fetch(new URL('/admin', collector), {
              method: 'HEAD', redirect: 'manual',
              headers: typeof token === 'string' ? { 'X-Admin-Token': token } : {},
            });
            // Allow Vite to transform its local entry only after the collector authorizes it.
            // Otherwise the proxy delivers the collector's login document or error.
            if (check.status === 204) return '/index.html';
          },
        },
        '/stream': collector,
        '/ask': collector,
        '/team': collector,
        '/studio': { target: collector, changeOrigin: false },
        '/office/config': collector,
        '/office/layout': collector,
        '/events': collector,
        '/healthz': collector,
      },
    },
  };
});
