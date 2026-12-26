/**
 * 上传前图片压缩：在浏览器端用 Canvas 缩放并重新编码，减小附件体积。
 *
 * - 仅处理 JPEG / PNG / WebP 静态图片（GIF / SVG 保持原样，避免破坏动画或矢量）；
 * - 最长边限制 2048px，优先 WebP（保留透明通道）/ JPEG 质量 0.82；
 * - 压缩后没有变小时回退原文件；任何失败也回退原文件，不阻断上传。
 */

const COMPRESSIBLE_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp'])
const MAX_IMAGE_EDGE = 2048
const IMAGE_QUALITY = 0.82

/** 按最长边等比缩放后的目标尺寸（纯函数，便于复用与测试）。 */
export function scaledImageDimensions(
  width: number,
  height: number,
  maxEdge: number = MAX_IMAGE_EDGE,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width, height }
  const longest = Math.max(width, height)
  if (longest <= maxEdge) return { width: Math.round(width), height: Math.round(height) }
  const scale = maxEdge / longest
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

function blobToFile(blob: Blob, source: File): File {
  return new File([blob], source.name, {
    type: blob.type || source.type,
    lastModified: source.lastModified,
  })
}

async function loadImageElement(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('图片解码失败'))
      image.src = url
    })
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality)
  })
}

/**
 * 压缩单张图片；非图片、已足够小或压缩失败的图片原样返回。
 */
export async function compressImageFile(file: File): Promise<File> {
  const mime = file.type.toLowerCase()
  if (!COMPRESSIBLE_IMAGE_TYPES.has(mime)) return file
  try {
    const image = await loadImageElement(file)
    const naturalWidth = image.naturalWidth || image.width
    const naturalHeight = image.naturalHeight || image.height
    if (naturalWidth <= 0 || naturalHeight <= 0) return file
    const target = scaledImageDimensions(naturalWidth, naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = target.width
    canvas.height = target.height
    const context = canvas.getContext('2d')
    if (context === null) return file
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, target.width, target.height)

    const preferredType = mime === 'image/png' || mime === 'image/webp' ? 'image/webp' : 'image/jpeg'
    let encoded = await canvasToBlob(canvas, preferredType, IMAGE_QUALITY)
    if (encoded === null) {
      encoded = await canvasToBlob(canvas, 'image/jpeg', IMAGE_QUALITY)
    }
    if (encoded === null || encoded.size === 0) return file
    // 压缩后更大（例如极小图片或编码不支持）则保留原图。
    if (encoded.size >= file.size) return file
    return blobToFile(encoded, file)
  } catch {
    return file
  }
}
