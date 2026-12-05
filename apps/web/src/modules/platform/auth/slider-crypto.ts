import CryptoJS from 'crypto-js'

export const SLIDER_BAR_WIDTH = 310
export const SLIDER_FIXED_Y = 5

/**
 * Exact AES-ECB + PKCS7 encryption matching Fast-Vben-Admin backend `_aes_decrypt`.
 */
export function aesEncryptEcb(value: string, secretKey: string): string {
  return CryptoJS.AES.encrypt(value, CryptoJS.enc.Utf8.parse(secretKey), {
    mode: CryptoJS.mode.ECB,
    padding: CryptoJS.pad.Pkcs7,
  }).toString()
}

export function aesDecryptEcb(value: string, secretKey: string): string {
  return CryptoJS.AES.decrypt(value, CryptoJS.enc.Utf8.parse(secretKey), {
    mode: CryptoJS.mode.ECB,
    padding: CryptoJS.pad.Pkcs7,
  }).toString(CryptoJS.enc.Utf8)
}

/**
 * G11 normalized coordinate formula:
 * x = (dragOffsetPx / renderedImageWidth) * 310, y = 5
 */
export function computeSliderPoint(
  dragOffsetPx: number,
  renderedImageWidth: number,
): { x: number; y: number } {
  if (renderedImageWidth <= 0) {
    return { x: 0, y: SLIDER_FIXED_Y }
  }
  const clampedOffset = Math.max(0, Math.min(dragOffsetPx, renderedImageWidth))
  const normalizedX = (clampedOffset / renderedImageWidth) * SLIDER_BAR_WIDTH
  return {
    x: Math.round(normalizedX * 100) / 100,
    y: SLIDER_FIXED_Y,
  }
}

export function buildSliderCheckPayload(params: {
  dragOffsetPx: number
  renderedImageWidth: number
  secretKey: string
}): { pointText: string; pointJson: string } {
  const point = computeSliderPoint(
    params.dragOffsetPx,
    params.renderedImageWidth,
  )
  const pointText = JSON.stringify(point)
  const pointJson = aesEncryptEcb(pointText, params.secretKey)
  return { pointText, pointJson }
}

export function buildSliderVerificationToken(params: {
  token: string
  pointText: string
  secretKey: string
}): string {
  return aesEncryptEcb(
    `${params.token}---${params.pointText}`,
    params.secretKey,
  )
}
