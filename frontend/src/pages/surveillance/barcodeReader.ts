import {
  BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatOneDReader, RGBLuminanceSource,
} from '@zxing/library'
import { retailCode } from './packageReference'

// This module is loaded only when the user selects a barcode photo.
export async function readBarcode(file: File): Promise<string | null> {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height))
    const w = Math.round(bitmap.width * scale)
    const h = Math.round(bitmap.height * scale)
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx || !w || !h) return null
    const hints = new Map<DecodeHintType, unknown>([
      [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A]],
      [DecodeHintType.TRY_HARDER, true],
    ])
    const reader = new MultiFormatOneDReader(hints)
    for (const rotate of [false, true]) {
      canvas.width = rotate ? h : w
      canvas.height = rotate ? w : h
      if (rotate) {
        ctx.translate(h, 0)
        ctx.rotate(Math.PI / 2)
      }
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(bitmap, 0, 0, w, h)
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      const source = new RGBLuminanceSource(new Int32Array(pixels.buffer), canvas.width, canvas.height)
      try {
        const code = retailCode(reader.decode(new BinaryBitmap(new HybridBinarizer(source)), hints).getText())
        if (code) return code
      } catch {
        // A vertical retail barcode needs the second pass.
      }
    }
    return null
  } finally {
    bitmap.close()
  }
}
