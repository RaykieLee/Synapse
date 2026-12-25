import { describe, expect, it } from 'vitest'
import {
  SLIDER_BAR_WIDTH,
  SLIDER_FIXED_Y,
  aesDecryptEcb,
  aesEncryptEcb,
  buildSliderCheckPayload,
  buildSliderVerificationToken,
  computeSliderPoint,
} from '@/modules/platform/auth/slider-crypto'

describe('slider-crypto', () => {
  const secretKey = '0123456789abcdef'

  it('encrypts and decrypts UTF-8 payloads using AES-128-ECB + PKCS7', () => {
    const plaintext = '{"x":155,"y":5}'
    const ciphertext = aesEncryptEcb(plaintext, secretKey)
    expect(ciphertext).toBeTruthy()
    expect(ciphertext).not.toEqual(plaintext)
    expect(aesDecryptEcb(ciphertext, secretKey)).toEqual(plaintext)
  })

  it('computes G11 normalized coordinates across desktop and mobile widths', () => {
    // Full-scale 400px image: target_x = 200 -> x = (200/400) * 310 = 155
    expect(computeSliderPoint(200, 400)).toEqual({
      x: 155,
      y: SLIDER_FIXED_Y,
    })

    // Mobile 326px width (e.g. 390px viewport): 50% drag -> x = 155
    expect(computeSliderPoint(163, 326)).toEqual({
      x: 155,
      y: SLIDER_FIXED_Y,
    })

    // Clamps negative and overflowing drag offsets
    expect(computeSliderPoint(-25, 360)).toEqual({ x: 0, y: SLIDER_FIXED_Y })
    expect(computeSliderPoint(500, 360)).toEqual({
      x: SLIDER_BAR_WIDTH,
      y: SLIDER_FIXED_Y,
    })
  })

  it('builds check payload and verification token matching backend format', () => {
    const token = 'test-slider-token-xyz'
    const { pointText, pointJson } = buildSliderCheckPayload({
      dragOffsetPx: 180,
      renderedImageWidth: 360,
      secretKey,
    })

    expect(JSON.parse(pointText)).toEqual({ x: 155, y: 5 })
    expect(aesDecryptEcb(pointJson, secretKey)).toEqual(pointText)

    const verification = buildSliderVerificationToken({
      token,
      pointText,
      secretKey,
    })
    expect(aesDecryptEcb(verification, secretKey)).toEqual(
      `${token}---${pointText}`,
    )
  })
})
