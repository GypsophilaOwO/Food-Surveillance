const limit = 5 * 1024 * 1024

// Re-encode camera originals before upload. Retain enough detail for small print
// while dropping EXIF and respecting the server's byte and pixel limits.
export async function prepareLabelPhoto(file: File) {
  if (file.size > 20 * 1024 * 1024) throw new Error('Photo too large')
  if (!window.createImageBitmap) {
    if (file.size <= limit && /^image\/(jpeg|png|gif)$/.test(file.type)) return { photo: file, small: false }
    throw new Error('Image decoding unavailable')
  }
  const image = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 2800 / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas unavailable')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    // Keep fine print legible after a second JPEG encoding. For large originals
    // lower JPEG quality before rejecting the photo. Always remove camera metadata.
    let blob: Blob | null = null
    for (const quality of [0.96, 0.92, 0.82]) {
      blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
      if (blob && blob.size <= limit) break
    }
    if (!blob || blob.size > limit) throw new Error('Photo too large')
    return {
      photo: new File([blob], 'label.jpg', { type: blob.type }),
      small: Math.max(image.width, image.height) < 800,
    }
  } finally {
    image.close()
  }
}
