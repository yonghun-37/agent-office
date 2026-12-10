import test from 'node:test'
import assert from 'node:assert/strict'
import { validBrandLogo } from '../dist/brand-logo.js'

test('stored logos are bounded raster images with complete PNG containers', () => {
  const prefix = 'data:image/png;base64,'
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jXkAAAAASUVORK5CYII='
  assert.ok(validBrandLogo(prefix + png))
  for (const invalid of [
    prefix + 'bm90YW5pbWFnZQ==',
    prefix + png.slice(0, -12),
    'data:image/svg+xml,<svg/>',
    'https://example.org/logo.png',
  ])
    assert.equal(validBrandLogo(invalid), false)
  const oversized = Buffer.from(png, 'base64')
  oversized.writeUInt32BE(50000, 16)
  assert.equal(validBrandLogo(prefix + oversized.toString('base64')), false)
})
