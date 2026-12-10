import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'AGENT_OFFICE_DEV_');
  const collector = env.AGENT_OFFICE_DEV_COLLECTOR_URL ?? 'http://127.0.0.1:8000';

  return {
    server: {
      proxy: {
        '/stream': collector,
        '/ask': collector,
        '/team': collector,
        '/office/config': collector,
        '/office/layout': collector,
        '/studio/activities': collector,
        '/events': collector,
        '/healthz': collector,
      },
    },
  };
});
