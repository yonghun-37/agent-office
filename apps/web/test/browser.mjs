import { chromium } from 'playwright'

export function launchBrowser() {
  if (process.env.AGENT_OFFICE_TEST_GPU !== '1')
    return chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  return chromium.launch({
    headless: false,
    env: { ...process.env, DISPLAY: process.env.DISPLAY || ':0', GALLIUM_DRIVER: 'd3d12' },
    args: ['--window-position=-2400,-2400', '--use-gl=angle', '--use-angle=gl'],
  })
}

export const testDpr = Object.entries(process.env).some(([key, value]) =>
  key.startsWith('AGENT_OFFICE_') && key.endsWith('SCREENSHOTS') && value,
) ? 1 : 0.5
