/** Photos larger than this, or wider/taller than MAX_SIDE, are shrunk in the browser before upload. */
export const DOWNSCALE_BYTES = 3_500_000
export const MAX_SIDE = 2560

export function needsDownscale(file: File, width: number, height: number): boolean {
  return file.size > DOWNSCALE_BYTES || Math.max(width, height) > MAX_SIDE
}

/**
 * Returns a JPEG no larger than MAX_SIDE on its long side, upright (EXIF orientation applied by the
 * browser). Falls back to the original file if the browser cannot decode it.
 */
export async function prepareImage(file: File): Promise<File> {
  if (typeof createImageBitmap !== 'function') return file
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    return file
  }
  if (!needsDownscale(file, bitmap.width, bitmap.height)) {
    bitmap.close()
    return file
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
  if (!blob) return file
  return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
}
