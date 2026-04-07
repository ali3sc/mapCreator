import cv from '@techstark/opencv-js'
import type { DetectionSettings, PixelCorners, Polygon } from './types'
import { clamp, contourComplexity, contourTouchesBorder } from './utils'

type DetectParams = {
  canvas: HTMLCanvasElement
  image: HTMLImageElement
  imageSize: { width: number; height: number }
  settings: DetectionSettings
  pixelCorners: PixelCorners
}

type DetectResult = {
  polygons: Polygon[]
  strategyLabel: 'color regions' | 'edge regions'
}

export const detectPolygonsFromImage = ({
  canvas,
  image,
  imageSize,
  settings,
  pixelCorners,
}: DetectParams): DetectResult => {
  canvas.width = imageSize.width
  canvas.height = imageSize.height
  const context = canvas.getContext('2d')
  if (!context) {
    throw new Error('Could not initialize canvas context.')
  }
  context.drawImage(image, 0, 0, imageSize.width, imageSize.height)

  let source: cv.Mat | null = null
  let gray: cv.Mat | null = null
  let rgb: cv.Mat | null = null
  let hsv: cv.Mat | null = null
  let hsvChannels: cv.MatVector | null = null
  let blurred: cv.Mat | null = null
  let edges: cv.Mat | null = null
  let kernel: cv.Mat | null = null
  let closedEdges: cv.Mat | null = null
  let regionMask: cv.Mat | null = null
  let denoisedMask: cv.Mat | null = null
  let saturationMask: cv.Mat | null = null
  let backgroundDiffMask: cv.Mat | null = null
  let diffRgb: cv.Mat | null = null
  let diffGray: cv.Mat | null = null
  let borderMask: cv.Mat | null = null
  let backgroundColorMat: cv.Mat | null = null
  let colorMask: cv.Mat | null = null
  let edgeBarrier: cv.Mat | null = null
  let separatedColorMask: cv.Mat | null = null
  let selectionMask: cv.Mat | null = null
  let contours: cv.MatVector | null = null
  let hierarchy: cv.Mat | null = null

  try {
    source = cv.imread(canvas)
    gray = new cv.Mat()
    rgb = new cv.Mat()
    hsv = new cv.Mat()
    hsvChannels = new cv.MatVector()
    blurred = new cv.Mat()
    edges = new cv.Mat()
    kernel = cv.Mat.ones(3, 3, cv.CV_8U)
    closedEdges = new cv.Mat()
    regionMask = new cv.Mat()
    denoisedMask = new cv.Mat()
    saturationMask = new cv.Mat()
    backgroundDiffMask = new cv.Mat()
    diffRgb = new cv.Mat()
    diffGray = new cv.Mat()
    colorMask = new cv.Mat()
    edgeBarrier = new cv.Mat()
    separatedColorMask = new cv.Mat()
    contours = new cv.MatVector()
    hierarchy = new cv.Mat()

    cv.cvtColor(source, gray, cv.COLOR_RGBA2GRAY)
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0)
    cv.Canny(blurred, edges, settings.cannyLow, settings.cannyHigh)
    cv.morphologyEx(edges, closedEdges, cv.MORPH_CLOSE, kernel, new cv.Point(-1, -1), 2)
    cv.bitwise_not(closedEdges, regionMask)
    cv.morphologyEx(regionMask, denoisedMask, cv.MORPH_OPEN, kernel, new cv.Point(-1, -1), 1)

    cv.cvtColor(source, rgb, cv.COLOR_RGBA2RGB)
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV)
    cv.split(hsv, hsvChannels)
    const saturationChannel = hsvChannels.get(1)
    cv.threshold(saturationChannel, saturationMask, settings.minSaturation, 255, cv.THRESH_BINARY)
    saturationChannel.delete()

    const borderInset = Math.max(4, Math.floor(Math.min(source.rows, source.cols) * 0.05))
    borderMask = cv.Mat.zeros(source.rows, source.cols, cv.CV_8UC1)
    cv.rectangle(borderMask, new cv.Point(0, 0), new cv.Point(source.cols - 1, source.rows - 1), new cv.Scalar(255), cv.FILLED)
    cv.rectangle(
      borderMask,
      new cv.Point(borderInset, borderInset),
      new cv.Point(source.cols - 1 - borderInset, source.rows - 1 - borderInset),
      new cv.Scalar(0),
      cv.FILLED,
    )

    const borderMean = cv.mean(rgb, borderMask)
    backgroundColorMat = new cv.Mat(
      source.rows,
      source.cols,
      cv.CV_8UC3,
      new cv.Scalar(borderMean[0], borderMean[1], borderMean[2], 0),
    )
    cv.absdiff(rgb, backgroundColorMat, diffRgb)
    cv.cvtColor(diffRgb, diffGray, cv.COLOR_RGB2GRAY)
    cv.threshold(diffGray, backgroundDiffMask, settings.minBackgroundDiff, 255, cv.THRESH_BINARY)

    cv.bitwise_or(saturationMask, backgroundDiffMask, colorMask)
    cv.morphologyEx(colorMask, colorMask, cv.MORPH_CLOSE, kernel, new cv.Point(-1, -1), 2)
    cv.morphologyEx(colorMask, colorMask, cv.MORPH_OPEN, kernel, new cv.Point(-1, -1), 1)
    cv.dilate(closedEdges, edgeBarrier, kernel, new cv.Point(-1, -1), 1)
    cv.bitwise_not(edgeBarrier, edgeBarrier)
    cv.bitwise_and(colorMask, edgeBarrier, separatedColorMask)
    cv.morphologyEx(separatedColorMask, separatedColorMask, cv.MORPH_OPEN, kernel, new cv.Point(-1, -1), 1)

    const colorCoverage = cv.countNonZero(separatedColorMask) / (source.rows * source.cols)
    const usingColorMask =
      settings.detectionMode === 'color' ||
      (settings.detectionMode === 'auto' && colorCoverage > 0.002)
    const contourInput = usingColorMask ? separatedColorMask : denoisedMask

    if (
      pixelCorners.topLeft &&
      pixelCorners.topRight &&
      pixelCorners.bottomRight &&
      pixelCorners.bottomLeft
    ) {
      selectionMask = cv.Mat.zeros(source.rows, source.cols, cv.CV_8UC1)
      const corners = [
        pixelCorners.topLeft,
        pixelCorners.topRight,
        pixelCorners.bottomRight,
        pixelCorners.bottomLeft,
      ]
      const contourData = new Int32Array(
        corners.flatMap((point) => [
          clamp(Math.round(point.x), 0, source!.cols - 1),
          clamp(Math.round(point.y), 0, source!.rows - 1),
        ]),
      )
      const roiContour = cv.matFromArray(4, 1, cv.CV_32SC2, contourData)
      const roiContours = new cv.MatVector()
      roiContours.push_back(roiContour)
      cv.fillPoly(selectionMask, roiContours, new cv.Scalar(255))
      roiContour.delete()
      roiContours.delete()
      cv.bitwise_and(contourInput, selectionMask, contourInput)
    }

    cv.findContours(contourInput, contours, hierarchy, cv.RETR_TREE, cv.CHAIN_APPROX_SIMPLE)

    const maxAllowedArea = source.rows * source.cols * 0.9
    const nextPolygons: Polygon[] = []

    for (let i = 0; i < contours.size(); i += 1) {
      const contour = contours.get(i)
      const area = cv.contourArea(contour)
      const rect = cv.boundingRect(contour)
      const rectArea = rect.width * rect.height
      const perimeter = cv.arcLength(contour, true)
      const extent = rectArea > 0 ? area / rectArea : 0
      const complexity = contourComplexity(area, perimeter)

      const looksLikeTextBlob =
        (rect.width < settings.minBlobWidth || rect.height < settings.minBlobHeight) ||
        extent < settings.minExtent ||
        complexity > settings.maxComplexity

      if (
        area < settings.minArea ||
        area > maxAllowedArea ||
        contourTouchesBorder(contour, source.cols, source.rows) ||
        looksLikeTextBlob
      ) {
        contour.delete()
        continue
      }

      const approximation = new cv.Mat()
      cv.approxPolyDP(contour, approximation, 0.01 * perimeter, true)

      const points = []
      for (let p = 0; p < approximation.data32S.length; p += 2) {
        points.push({
          x: approximation.data32S[p],
          y: approximation.data32S[p + 1],
        })
      }

      if (points.length >= 3) {
        nextPolygons.push({
          id: i + 1,
          points,
          area,
          enabled: true,
        })
      }
      approximation.delete()
      contour.delete()
    }

    nextPolygons.sort((left, right) => right.area - left.area)
    return {
      polygons: nextPolygons,
      strategyLabel: usingColorMask ? 'color regions' : 'edge regions',
    }
  } finally {
    source?.delete()
    gray?.delete()
    rgb?.delete()
    hsv?.delete()
    hsvChannels?.delete()
    blurred?.delete()
    edges?.delete()
    kernel?.delete()
    closedEdges?.delete()
    regionMask?.delete()
    denoisedMask?.delete()
    saturationMask?.delete()
    backgroundDiffMask?.delete()
    diffRgb?.delete()
    diffGray?.delete()
    borderMask?.delete()
    backgroundColorMat?.delete()
    colorMask?.delete()
    edgeBarrier?.delete()
    separatedColorMask?.delete()
    selectionMask?.delete()
    contours?.delete()
    hierarchy?.delete()
  }
}
