import { fileURLToPath } from 'node:url'
import { build } from 'vite'

export function buildBrowserBundle(outDir) {
  const screenshots = Object.entries(process.env).some(([key, value]) =>
    key.startsWith('AGENT_OFFICE_') && key.endsWith('SCREENSHOTS') && value)
  return build({
    root: fileURLToPath(new URL('../', import.meta.url)),
    envDir: false,
    logLevel: 'warn',
    define: { 'import.meta.env.AGENT_OFFICE_TEST_RENDER': JSON.stringify(screenshots ? 'full' : 'light') },
    build: { outDir, emptyOutDir: true, reportCompressedSize: false },
  })
}
