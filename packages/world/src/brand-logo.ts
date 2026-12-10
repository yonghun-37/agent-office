// Uploaded artwork is rasterized before persistence. Validate the same envelope for API writes.
export function validBrandLogo(value: string): boolean {
  const prefix = 'data:image/png;base64,'
  if (!value.startsWith(prefix) || value.length > 350000) return false
  let png: string
  try {
    png = atob(value.slice(prefix.length))
  } catch {
    return false
  }
  if (!png.startsWith('\x89PNG\r\n\x1a\n') || png.slice(12, 16) !== 'IHDR') return false
  const uint32 = (i: number) =>
    png.charCodeAt(i) * 0x1000000 +
    png.charCodeAt(i + 1) * 0x10000 +
    png.charCodeAt(i + 2) * 256 +
    png.charCodeAt(i + 3)
  const width = uint32(16),
    height = uint32(20)
  if (uint32(8) !== 13 || !width || !height || Math.max(width, height) > 512) return false
  let pixels = false
  for (let i = 8; i + 12 <= png.length;) {
    const size = uint32(i),
      type = png.slice(i + 4, i + 8)
    i += size + 12
    if (i > png.length) return false
    if (type === 'IDAT' && size) pixels = true
    if (type === 'IEND') return pixels && size === 0 && i === png.length
  }
  return false
}
