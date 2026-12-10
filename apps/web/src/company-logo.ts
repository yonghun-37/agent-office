/** Decode in image context, then keep pixels only. No uploaded markup enters the DOM or project. */
export async function companyLogo(file: File): Promise<string> {
  if (!['image/png', 'image/svg+xml'].includes(file.type) || !file.size || file.size > 256 * 1024)
    throw new Error('256 KB 이하의 PNG 또는 SVG를 선택하세요.')
  if (file.type === 'image/svg+xml') {
    const svg = await file.text()
    if (/<!DOCTYPE|<!ENTITY/i.test(svg)) throw new Error('외부 문서 선언이 있는 SVG는 사용할 수 없습니다.')
  } else {
    const header = new DataView(await file.slice(0, 24).arrayBuffer())
    if (
      header.byteLength < 24 ||
      header.getUint32(0) !== 0x89504e47 ||
      Math.max(header.getUint32(16), header.getUint32(20)) > 4096
    )
      throw new Error('가로·세로 4096픽셀 이하의 PNG를 선택하세요.')
  }
  const image = new Image(),
    url = URL.createObjectURL(file)
  try {
    image.src = url
    await image.decode()
    const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    const raster = canvas.toDataURL('image/png')
    if (raster.length > 350000)
      throw new Error('변환된 로고가 256 KB를 초과합니다. 작은 이미지를 선택하세요.')
    return raster
  } finally {
    URL.revokeObjectURL(url)
  }
}
