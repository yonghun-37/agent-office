import { CanvasTexture, SRGBColorSpace } from 'three'

export const screenStyles = ['claude', 'opencode', 'codex', 'windows'] as const
export const tileWidth = 224, tileHeight = 128

// Four columns, two cursor states. All artwork and sample text are local to the scene.
export function createMonitorAtlas() {
  const canvas = document.createElement('canvas')
  canvas.width = tileWidth * screenStyles.length
  canvas.height = tileHeight * 2
  const ctx = canvas.getContext('2d')!
  function rect(color: string, x: number, y: number, w: number, h: number, radius = 0) {
    ctx.fillStyle = color
    if (!radius) return ctx.fillRect(x, y, w, h)
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, radius)
    ctx.fill()
  }
  function text(value: string, x: number, y: number, color: string, font = '12px monospace') {
    ctx.font = font
    ctx.fillStyle = color
    ctx.fillText(value, x, y)
  }
  function ridge(color: string, points: number[][]) {
    ctx.fillStyle = color
    ctx.beginPath()
    for (const [x, y] of points) ctx.lineTo(x, y)
    ctx.fill()
  }
  for (const [column, style] of screenStyles.entries()) {
    for (let frame = 0; frame < 2; frame++) {
      ctx.save()
      ctx.translate(column * tileWidth, frame * tileHeight)
      ctx.beginPath()
      ctx.rect(0, 0, tileWidth, tileHeight)
      ctx.clip()
      if (style === 'claude') {
        rect('#f6eddf', 0, 0, 224, 128)
        rect('#e6d8c8', 0, 0, 28, 128)
        for (const y of [15, 34, 45, 56]) rect('#a38875', 8, y, y === 15 ? 11 : 14, 2)
        text('Claude', 38, 26, '#51382f', 'bold 23px Georgia, serif')
        rect('#d9b79f', 87, 35, 126, 22, 7)
        text('Review lot 24?', 96, 50, '#47342e', '13px sans-serif')
        rect('#fffbf5', 37, 64, 153, 28, 7)
        rect('#b46d4b', 38, 69, 3, 18)
        text('All checks passed.', 47, 82, '#58473b', '13px sans-serif')
        rect('#cdbdae', 36, 99, 178, 22, 6)
        rect('#fffaf4', 37, 100, 176, 20, 5)
        text('Reply', 47, 114, '#806a59', '12px sans-serif')
        rect('#a76546', 195, 104, 13, 12, 3)
        if (frame) rect('#85573e', 78, 104, 2, 11)
      } else if (style === 'opencode') {
        rect('#13252c', 0, 0, 224, 128)
        rect('#233c44', 0, 0, 224, 21)
        text('WORKSPACE  /  lab', 10, 15, '#c9e3db')
        rect('#67ceae', 8, 31, 3, 62)
        text('> inspect batch', 19, 41, '#eff6db', 'bold 14px monospace')
        text('read  lot.json', 19, 62, '#82d8c2')
        text('tool  check_yield', 19, 78, '#82d8c2')
        text('done  12 records', 19, 94, '#e9c78b')
        rect('#39786e', 0, 104, 224, 24)
        text('opencode', 9, 122, '#fbfff4', 'bold 17px monospace')
        text('READY', 171, 120, '#daf6eb', '11px monospace')
        if (frame) rect('#ddf6ca', 147, 85, 6, 10)
      } else if (style === 'codex') {
        rect('#201f31', 0, 0, 224, 128)
        text('codex >', 10, 26, '#e6deff', 'bold 23px monospace')
        text('patch preview', 10, 44, '#bbb1cc')
        rect('#383349', 0, 51, 224, 17)
        text('@@ src/lot.ts', 10, 64, '#c4b7fc')
        rect('#442c3c', 0, 69, 224, 17)
        text('- state: "queued"', 10, 82, '#ffb5bf')
        rect('#263c36', 0, 87, 224, 17)
        text('+ state: "ready"', 10, 100, '#a5efbd')
        text('codex >', 10, 121, '#c2b4ff')
        if (frame) rect('#ded7fc', 69, 111, 8, 11)
      } else {
        const sky = ctx.createLinearGradient(0, 0, 224, 105)
        sky.addColorStop(0, '#3863a1')
        sky.addColorStop(1, '#9cd8d5')
        ctx.fillStyle = sky
        ctx.fillRect(0, 0, 224, 128)
        ridge('#679fae', [[0, 81], [37, 52], [97, 87], [153, 35], [224, 73], [224, 118], [0, 118]])
        ridge('#375888', [[0, 103], [45, 78], [88, 94], [176, 54], [224, 81], [224, 118], [0, 118]])
        rect('#f4f7ef', 81, 19, 124, 73, 3)
        rect('#d2dedf', 81, 19, 124, 18, 3)
        text('Windows', 88, 33, '#29405a', 'bold 14px sans-serif')
        rect('#698299', 191, 26, 7, 2)
        rect('#e2e9e8', 81, 38, 25, 54)
        for (const [row, caption] of ['Samples', 'Reports', 'Archive'].entries()) {
          const y = 42 + row * 16
          rect('#ce9951', 114, y, 12, 9, 2)
          text(caption, 132, y + 9, '#354958', '12px sans-serif')
        }
        rect('#263c5d', 0, 106, 224, 22)
        rect('#527b99', 5, 109, 40, 16, 3)
        text('Start', 11, 121, '#fff', 'bold 11px sans-serif')
        for (const [i, color] of ['#e8b766', '#8dc4af', '#acb6de'].entries())
          rect(color, 53 + i * 19, 112, 11, 11, 3)
        text('09:41', 181, 121, '#e5f4fa', '11px monospace')
        const x = frame ? 155 : 152
        ridge('#273949', [[x, 75], [x + 1, 89], [x + 5, 85], [x + 10, 84]])
      }
      ctx.restore()
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}
