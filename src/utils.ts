import type cv from '@techstark/opencv-js'

export const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

export const toNumber = (value: string) => Number.parseFloat(value.trim())

export const isFiniteNumber = (value: number) => Number.isFinite(value)

export const contourTouchesBorder = (contour: cv.Mat, width: number, height: number, margin = 2) => {
  for (let index = 0; index < contour.data32S.length; index += 2) {
    const x = contour.data32S[index]
    const y = contour.data32S[index + 1]
    if (x <= margin || y <= margin || x >= width - 1 - margin || y >= height - 1 - margin) {
      return true
    }
  }
  return false
}

export const contourComplexity = (area: number, perimeter: number) => {
  if (area <= 0) {
    return Number.POSITIVE_INFINITY
  }
  return (perimeter * perimeter) / (4 * Math.PI * area)
}

export const isTypingElement = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  const tag = target.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable
}
