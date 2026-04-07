import { useEffect, useMemo, useRef, useState } from 'react'
import cv from '@techstark/opencv-js'
import './App.css'

type Point = {
  x: number
  y: number
}

type Polygon = {
  id: number
  points: Point[]
  area: number
  enabled: boolean
}

type GeoCorner = {
  lat: string
  lon: string
}

type DragState = {
  polygonId: number
  pointIndex: number
} | null

type CornerKey = 'topLeft' | 'bottomRight'
type DetectionMode = 'auto' | 'edge' | 'color'

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

const toNumber = (value: string) => Number.parseFloat(value.trim())

const isFiniteNumber = (value: number) => Number.isFinite(value)

const contourTouchesBorder = (contour: cv.Mat, width: number, height: number, margin = 2) => {
  for (let index = 0; index < contour.data32S.length; index += 2) {
    const x = contour.data32S[index]
    const y = contour.data32S[index + 1]
    if (x <= margin || y <= margin || x >= width - 1 - margin || y >= height - 1 - margin) {
      return true
    }
  }
  return false
}

const contourComplexity = (area: number, perimeter: number) => {
  if (area <= 0) {
    return Number.POSITIVE_INFINITY
  }
  return (perimeter * perimeter) / (4 * Math.PI * area)
}

const isTypingElement = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  const tag = target.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable
}

function App() {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const processCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const [cvReady, setCvReady] = useState(false)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [imageName, setImageName] = useState('')
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 })
  const [displaySize, setDisplaySize] = useState({ width: 0, height: 0 })
  const [activeCornerPick, setActiveCornerPick] = useState<CornerKey | null>(null)
  const [pixelCorners, setPixelCorners] = useState<Record<CornerKey, Point | null>>({
    topLeft: null,
    bottomRight: null,
  })
  const [geoCorners, setGeoCorners] = useState<Record<CornerKey, GeoCorner>>({
    topLeft: { lat: '', lon: '' },
    bottomRight: { lat: '', lon: '' },
  })
  const [polygons, setPolygons] = useState<Polygon[]>([])
  const [selectedPolygonId, setSelectedPolygonId] = useState<number | null>(null)
  const [dragState, setDragState] = useState<DragState>(null)
  const [isDetecting, setIsDetecting] = useState(false)
  const [status, setStatus] = useState('Upload an image to start.')
  const [minArea, setMinArea] = useState(600)
  const [cannyLow, setCannyLow] = useState(70)
  const [cannyHigh, setCannyHigh] = useState(180)
  const [detectionMode, setDetectionMode] = useState<DetectionMode>('auto')
  const [minSaturation, setMinSaturation] = useState(25)
  const [minBackgroundDiff, setMinBackgroundDiff] = useState(14)
  const [minBlobWidth, setMinBlobWidth] = useState(14)
  const [minBlobHeight, setMinBlobHeight] = useState(14)
  const [minExtent, setMinExtent] = useState(0.2)
  const [maxComplexity, setMaxComplexity] = useState(22)

  const cvModule = cv as typeof cv & { onRuntimeInitialized?: () => void }

  useEffect(() => {
    if (typeof cvModule.getBuildInformation === 'function') {
      setCvReady(true)
      return
    }
    cvModule.onRuntimeInitialized = () => {
      setCvReady(true)
    }
  }, [cvModule])

  useEffect(() => {
    return () => {
      if (imageUrl) {
        URL.revokeObjectURL(imageUrl)
      }
    }
  }, [imageUrl])

  useEffect(() => {
    const updateDisplaySize = () => {
      if (!imageRef.current) {
        return
      }
      const rect = imageRef.current.getBoundingClientRect()
      setDisplaySize({
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      })
    }
    updateDisplaySize()
    window.addEventListener('resize', updateDisplaySize)
    return () => {
      window.removeEventListener('resize', updateDisplaySize)
    }
  }, [imageUrl, imageSize.width, imageSize.height])

  useEffect(() => {
    if (!dragState || !stageRef.current || imageSize.width === 0 || imageSize.height === 0) {
      return
    }

    const handleMouseMove = (event: MouseEvent) => {
      const rect = stageRef.current?.getBoundingClientRect()
      if (!rect) {
        return
      }
      const normalizedX = clamp((event.clientX - rect.left) / rect.width, 0, 1)
      const normalizedY = clamp((event.clientY - rect.top) / rect.height, 0, 1)
      const x = normalizedX * imageSize.width
      const y = normalizedY * imageSize.height

      setPolygons((previous) =>
        previous.map((polygon) => {
          if (polygon.id !== dragState.polygonId) {
            return polygon
          }
          const nextPoints = polygon.points.map((point, index) =>
            index === dragState.pointIndex ? { x, y } : point,
          )
          return { ...polygon, points: nextPoints }
        }),
      )
    }

    const handleMouseUp = () => {
      setDragState(null)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }
  }, [dragState, imageSize.width, imageSize.height])

  useEffect(() => {
    const handleShortcuts = (event: KeyboardEvent) => {
      if (isTypingElement(event.target)) {
        return
      }

      if (event.key === 'Escape') {
        setSelectedPolygonId(null)
        return
      }

      if (!selectedPolygonId) {
        return
      }

      if (event.key.toLowerCase() === 'x') {
        event.preventDefault()
        setPolygons((previous) =>
          previous.map((polygon) =>
            polygon.id === selectedPolygonId ? { ...polygon, enabled: !polygon.enabled } : polygon,
          ),
        )
      }
    }

    window.addEventListener('keydown', handleShortcuts)
    return () => {
      window.removeEventListener('keydown', handleShortcuts)
    }
  }, [selectedPolygonId])

  const validGeoCorners = useMemo(() => {
    const topLat = toNumber(geoCorners.topLeft.lat)
    const topLon = toNumber(geoCorners.topLeft.lon)
    const bottomLat = toNumber(geoCorners.bottomRight.lat)
    const bottomLon = toNumber(geoCorners.bottomRight.lon)
    if (
      !isFiniteNumber(topLat) ||
      !isFiniteNumber(topLon) ||
      !isFiniteNumber(bottomLat) ||
      !isFiniteNumber(bottomLon)
    ) {
      return null
    }
    return {
      topLeft: { lat: topLat, lon: topLon },
      bottomRight: { lat: bottomLat, lon: bottomLon },
    }
  }, [geoCorners])

  const canExport =
    polygons.some((polygon) => polygon.enabled) &&
    Boolean(pixelCorners.topLeft) &&
    Boolean(pixelCorners.bottomRight) &&
    Boolean(validGeoCorners)

  const selectedPolygon = useMemo(
    () => polygons.find((polygon) => polygon.id === selectedPolygonId) ?? null,
    [polygons, selectedPolygonId],
  )

  const toImagePointFromMouse = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect || imageSize.width === 0 || imageSize.height === 0) {
      return null
    }
    const normalizedX = clamp((clientX - rect.left) / rect.width, 0, 1)
    const normalizedY = clamp((clientY - rect.top) / rect.height, 0, 1)
    return {
      x: normalizedX * imageSize.width,
      y: normalizedY * imageSize.height,
    }
  }

  const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) {
      return
    }
    const objectUrl = URL.createObjectURL(file)
    setImageUrl((previous) => {
      if (previous) {
        URL.revokeObjectURL(previous)
      }
      return objectUrl
    })
    setImageName(file.name)
    setPolygons([])
    setSelectedPolygonId(null)
    setPixelCorners({
      topLeft: null,
      bottomRight: null,
    })
    setStatus('Image loaded. Pick top-left and bottom-right calibration corners.')
  }

  const handleImageLoaded = () => {
    if (!imageRef.current) {
      return
    }
    setImageSize({
      width: imageRef.current.naturalWidth,
      height: imageRef.current.naturalHeight,
    })
    const rect = imageRef.current.getBoundingClientRect()
    setDisplaySize({
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    })
  }

  const handleOverlayClick = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!activeCornerPick) {
      return
    }
    const point = toImagePointFromMouse(event.clientX, event.clientY)
    if (!point) {
      return
    }
    setPixelCorners((previous) => ({
      ...previous,
      [activeCornerPick]: point,
    }))
    setActiveCornerPick(null)
  }

  const convertPolygonToSvgPoints = (points: Point[]) => {
    if (imageSize.width === 0 || imageSize.height === 0 || displaySize.width === 0 || displaySize.height === 0) {
      return ''
    }
    return points
      .map((point) => {
        const x = (point.x / imageSize.width) * displaySize.width
        const y = (point.y / imageSize.height) * displaySize.height
        return `${x},${y}`
      })
      .join(' ')
  }

  const detectPolygons = () => {
    if (!cvReady) {
      setStatus('OpenCV is still loading. Wait a moment and try again.')
      return
    }
    if (!imageRef.current || !processCanvasRef.current) {
      setStatus('Upload an image first.')
      return
    }
    setIsDetecting(true)
    setStatus('Running polygon detection...')

    window.requestAnimationFrame(() => {
      const canvas = processCanvasRef.current
      const img = imageRef.current
      if (!canvas || !img) {
        setIsDetecting(false)
        return
      }

      canvas.width = imageSize.width
      canvas.height = imageSize.height
      const context = canvas.getContext('2d')
      if (!context) {
        setStatus('Could not initialize canvas context.')
        setIsDetecting(false)
        return
      }
      context.drawImage(img, 0, 0, imageSize.width, imageSize.height)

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
        cv.Canny(blurred, edges, cannyLow, cannyHigh)
        cv.morphologyEx(edges, closedEdges, cv.MORPH_CLOSE, kernel, new cv.Point(-1, -1), 2)
        cv.bitwise_not(closedEdges, regionMask)
        cv.morphologyEx(regionMask, denoisedMask, cv.MORPH_OPEN, kernel, new cv.Point(-1, -1), 1)

        cv.cvtColor(source, rgb, cv.COLOR_RGBA2RGB)
        cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV)
        cv.split(hsv, hsvChannels)
        const saturationChannel = hsvChannels.get(1)
        cv.threshold(saturationChannel, saturationMask, minSaturation, 255, cv.THRESH_BINARY)
        saturationChannel.delete()

        const borderInset = Math.max(4, Math.floor(Math.min(source.rows, source.cols) * 0.05))
        borderMask = cv.Mat.zeros(source.rows, source.cols, cv.CV_8UC1)
        cv.rectangle(
          borderMask,
          new cv.Point(0, 0),
          new cv.Point(source.cols - 1, source.rows - 1),
          new cv.Scalar(255),
          cv.FILLED,
        )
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
        cv.threshold(
          diffGray,
          backgroundDiffMask,
          minBackgroundDiff,
          255,
          cv.THRESH_BINARY,
        )

        cv.bitwise_or(saturationMask, backgroundDiffMask, colorMask)
        cv.morphologyEx(colorMask, colorMask, cv.MORPH_CLOSE, kernel, new cv.Point(-1, -1), 2)
        cv.morphologyEx(colorMask, colorMask, cv.MORPH_OPEN, kernel, new cv.Point(-1, -1), 1)
        cv.dilate(closedEdges, edgeBarrier, kernel, new cv.Point(-1, -1), 1)
        cv.bitwise_not(edgeBarrier, edgeBarrier)
        cv.bitwise_and(colorMask, edgeBarrier, separatedColorMask)
        cv.morphologyEx(
          separatedColorMask,
          separatedColorMask,
          cv.MORPH_OPEN,
          kernel,
          new cv.Point(-1, -1),
          1,
        )

        const colorCoverage = cv.countNonZero(separatedColorMask) / (source.rows * source.cols)
        const usingColorMask =
          detectionMode === 'color' ||
          (detectionMode === 'auto' && colorCoverage > 0.002)
        const contourInput = usingColorMask ? separatedColorMask : denoisedMask

        if (pixelCorners.topLeft && pixelCorners.bottomRight) {
          const xMin = clamp(
            Math.round(Math.min(pixelCorners.topLeft.x, pixelCorners.bottomRight.x)),
            0,
            source.cols - 1,
          )
          const xMax = clamp(
            Math.round(Math.max(pixelCorners.topLeft.x, pixelCorners.bottomRight.x)),
            0,
            source.cols - 1,
          )
          const yMin = clamp(
            Math.round(Math.min(pixelCorners.topLeft.y, pixelCorners.bottomRight.y)),
            0,
            source.rows - 1,
          )
          const yMax = clamp(
            Math.round(Math.max(pixelCorners.topLeft.y, pixelCorners.bottomRight.y)),
            0,
            source.rows - 1,
          )
          selectionMask = cv.Mat.zeros(source.rows, source.cols, cv.CV_8UC1)
          cv.rectangle(
            selectionMask,
            new cv.Point(xMin, yMin),
            new cv.Point(xMax, yMax),
            new cv.Scalar(255),
            cv.FILLED,
          )
          cv.bitwise_and(contourInput, selectionMask, contourInput)
        }

        const retrievalMode = cv.RETR_TREE

        cv.findContours(
          contourInput,
          contours,
          hierarchy,
          retrievalMode,
          cv.CHAIN_APPROX_SIMPLE,
        )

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
            (rect.width < minBlobWidth || rect.height < minBlobHeight) ||
            extent < minExtent ||
            complexity > maxComplexity

          if (
            area < minArea ||
            area > maxAllowedArea ||
            contourTouchesBorder(contour, source.cols, source.rows) ||
            looksLikeTextBlob
          ) {
            contour.delete()
            continue
          }

          const approximation = new cv.Mat()
          cv.approxPolyDP(contour, approximation, 0.01 * perimeter, true)

          const points: Point[] = []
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
        setPolygons(nextPolygons)
        setSelectedPolygonId(nextPolygons[0]?.id ?? null)
        const strategyLabel = usingColorMask ? 'color regions' : 'edge regions'
        setStatus(
          `Detected ${nextPolygons.length} polygon(s) using ${strategyLabel}. You can click and drag vertices to edit.`,
        )
      } catch (error) {
        console.error(error)
        setStatus('Detection failed. Try adjusting thresholds or using a cleaner image.')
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
        setIsDetecting(false)
      }
    })
  }

  const pixelToGeo = (point: Point) => {
    if (!pixelCorners.topLeft || !pixelCorners.bottomRight || !validGeoCorners) {
      return null
    }
    const xSpan = pixelCorners.bottomRight.x - pixelCorners.topLeft.x
    const ySpan = pixelCorners.bottomRight.y - pixelCorners.topLeft.y
    if (Math.abs(xSpan) < 1e-6 || Math.abs(ySpan) < 1e-6) {
      return null
    }
    const xRatio = (point.x - pixelCorners.topLeft.x) / xSpan
    const yRatio = (point.y - pixelCorners.topLeft.y) / ySpan
    return {
      lon: validGeoCorners.topLeft.lon + xRatio * (validGeoCorners.bottomRight.lon - validGeoCorners.topLeft.lon),
      lat: validGeoCorners.topLeft.lat + yRatio * (validGeoCorners.bottomRight.lat - validGeoCorners.topLeft.lat),
    }
  }

  const buildGeoJson = () => {
    const features = polygons
      .filter((polygon) => polygon.enabled)
      .map((polygon) => {
        const coordinates = polygon.points
          .map((point) => pixelToGeo(point))
          .filter((point): point is { lat: number; lon: number } => point !== null)
          .map((point) => [point.lon, point.lat])
        if (coordinates.length >= 3) {
          coordinates.push([...coordinates[0]])
        }
        return {
          type: 'Feature' as const,
          properties: {
            id: polygon.id,
            area_px: polygon.area,
          },
          geometry: {
            type: 'Polygon' as const,
            coordinates: [coordinates],
          },
        }
      })
      .filter((feature) => feature.geometry.coordinates[0].length >= 4)

    return {
      type: 'FeatureCollection' as const,
      features,
    }
  }

  const exportGeoJson = () => {
    if (!canExport) {
      setStatus('Need polygons + both pixel corners + valid lat/lon values before export.')
      return
    }
    const geojson = buildGeoJson()
    const blob = new Blob([JSON.stringify(geojson, null, 2)], {
      type: 'application/geo+json',
    })
    const downloadUrl = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = downloadUrl
    anchor.download = `${imageName || 'floorplan'}-polygons.geojson`
    anchor.click()
    URL.revokeObjectURL(downloadUrl)
    setStatus(`Exported ${geojson.features.length} feature(s) as GeoJSON.`)
  }

  const togglePolygon = (polygonId: number) => {
    setPolygons((previous) =>
      previous.map((polygon) =>
        polygon.id === polygonId ? { ...polygon, enabled: !polygon.enabled } : polygon,
      ),
    )
  }

  return (
    <main className="app">
      <header className="card controls">
        <h1>Floorplan to GeoJSON</h1>
        <p className="muted">
          Upload a map image, georeference two corners, detect polygons, then review and export.
        </p>
        <div className="control-row">
          <label className="input-group">
            <span>1) Upload floorplan image</span>
            <input type="file" accept="image/*" onChange={handleImageUpload} />
          </label>
          <div className="button-group">
            <button
              type="button"
              className={activeCornerPick === 'topLeft' ? 'active' : ''}
              onClick={() => setActiveCornerPick('topLeft')}
              disabled={!imageUrl}
            >
              Pick Top-Left Pixel
            </button>
            <button
              type="button"
              className={activeCornerPick === 'bottomRight' ? 'active' : ''}
              onClick={() => setActiveCornerPick('bottomRight')}
              disabled={!imageUrl}
            >
              Pick Bottom-Right Pixel
            </button>
          </div>
        </div>

        <div className="grid">
          <section className="sub-card">
            <h2>2) Enter real-world coordinates</h2>
            <div className="coord-grid">
              <label>
                <span>Top-left lat</span>
                <input
                  type="number"
                  value={geoCorners.topLeft.lat}
                  onChange={(event) =>
                    setGeoCorners((previous) => ({
                      ...previous,
                      topLeft: { ...previous.topLeft, lat: event.target.value },
                    }))
                  }
                />
              </label>
              <label>
                <span>Top-left lon</span>
                <input
                  type="number"
                  value={geoCorners.topLeft.lon}
                  onChange={(event) =>
                    setGeoCorners((previous) => ({
                      ...previous,
                      topLeft: { ...previous.topLeft, lon: event.target.value },
                    }))
                  }
                />
              </label>
              <label>
                <span>Bottom-right lat</span>
                <input
                  type="number"
                  value={geoCorners.bottomRight.lat}
                  onChange={(event) =>
                    setGeoCorners((previous) => ({
                      ...previous,
                      bottomRight: { ...previous.bottomRight, lat: event.target.value },
                    }))
                  }
                />
              </label>
              <label>
                <span>Bottom-right lon</span>
                <input
                  type="number"
                  value={geoCorners.bottomRight.lon}
                  onChange={(event) =>
                    setGeoCorners((previous) => ({
                      ...previous,
                      bottomRight: { ...previous.bottomRight, lon: event.target.value },
                    }))
                  }
                />
              </label>
            </div>
          </section>

          <section className="sub-card">
            <h2>3) Detection settings</h2>
            <div className="setting-grid">
              <label>
                <span>Min area (px)</span>
                <input
                  type="number"
                  min={1}
                  value={minArea}
                  onChange={(event) => setMinArea(Math.max(1, Number(event.target.value) || 1))}
                />
              </label>
              <label>
                <span>Canny low</span>
                <input
                  type="number"
                  min={1}
                  value={cannyLow}
                  onChange={(event) => setCannyLow(Math.max(1, Number(event.target.value) || 1))}
                />
              </label>
              <label>
                <span>Canny high</span>
                <input
                  type="number"
                  min={1}
                  value={cannyHigh}
                  onChange={(event) => setCannyHigh(Math.max(1, Number(event.target.value) || 1))}
                />
              </label>
              <label>
                <span>Detection mode</span>
                <select
                  value={detectionMode}
                  onChange={(event) => setDetectionMode(event.target.value as DetectionMode)}
                >
                  <option value="auto">Auto (color first)</option>
                  <option value="color">Color regions only</option>
                  <option value="edge">Edge regions only</option>
                </select>
              </label>
              <label>
                <span>Min color saturation</span>
                <input
                  type="number"
                  min={0}
                  max={255}
                  value={minSaturation}
                  onChange={(event) =>
                    setMinSaturation(clamp(Number(event.target.value) || 0, 0, 255))
                  }
                />
              </label>
              <label>
                <span>Min difference from background</span>
                <input
                  type="number"
                  min={0}
                  max={255}
                  value={minBackgroundDiff}
                  onChange={(event) =>
                    setMinBackgroundDiff(clamp(Number(event.target.value) || 0, 0, 255))
                  }
                />
              </label>
              <label>
                <span>Min text blob width (px)</span>
                <input
                  type="number"
                  min={1}
                  value={minBlobWidth}
                  onChange={(event) => setMinBlobWidth(Math.max(1, Number(event.target.value) || 1))}
                />
              </label>
              <label>
                <span>Min text blob height (px)</span>
                <input
                  type="number"
                  min={1}
                  value={minBlobHeight}
                  onChange={(event) => setMinBlobHeight(Math.max(1, Number(event.target.value) || 1))}
                />
              </label>
              <label>
                <span>Min fill ratio (extent)</span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={minExtent}
                  onChange={(event) => setMinExtent(clamp(Number(event.target.value) || 0, 0, 1))}
                />
              </label>
              <label>
                <span>Max contour complexity</span>
                <input
                  type="number"
                  min={1}
                  step={0.1}
                  value={maxComplexity}
                  onChange={(event) => setMaxComplexity(Math.max(1, Number(event.target.value) || 1))}
                />
              </label>
            </div>
            <div className="button-group">
              <button type="button" onClick={detectPolygons} disabled={!imageUrl || isDetecting || !cvReady}>
                {isDetecting ? 'Detecting...' : '4) Detect Polygons'}
              </button>
              <button type="button" onClick={exportGeoJson} disabled={!canExport}>
                5) Export GeoJSON
              </button>
            </div>
          </section>
        </div>

        <p className="status">{status}</p>
      </header>

      <section className="card stage-card">
        <h2>Preview and edit</h2>
        {!imageUrl ? (
          <p className="muted">No image uploaded yet.</p>
        ) : (
          <div className="stage-wrap">
            <div className="stage" ref={stageRef}>
              <img
                ref={imageRef}
                src={imageUrl}
                alt="Uploaded floorplan"
                onLoad={handleImageLoaded}
                draggable={false}
              />
              <svg
                width={displaySize.width}
                height={displaySize.height}
                className={`overlay ${activeCornerPick ? 'crosshair' : ''}`}
                onClick={handleOverlayClick}
              >
                {polygons.map((polygon) => (
                  <polygon
                    key={polygon.id}
                    points={convertPolygonToSvgPoints(polygon.points)}
                    className={[
                      'shape',
                      polygon.id === selectedPolygonId ? 'selected' : '',
                      polygon.enabled ? '' : 'disabled',
                    ]
                      .join(' ')
                      .trim()}
                    onClick={(event) => {
                      event.stopPropagation()
                      setSelectedPolygonId(polygon.id)
                    }}
                  />
                ))}

                {pixelCorners.topLeft && (
                  <g>
                    <circle
                      className="corner-marker top-left"
                      cx={(pixelCorners.topLeft.x / imageSize.width) * displaySize.width}
                      cy={(pixelCorners.topLeft.y / imageSize.height) * displaySize.height}
                      r={7}
                    />
                    <text
                      x={(pixelCorners.topLeft.x / imageSize.width) * displaySize.width + 10}
                      y={(pixelCorners.topLeft.y / imageSize.height) * displaySize.height - 10}
                    >
                      TL
                    </text>
                  </g>
                )}

                {pixelCorners.bottomRight && (
                  <g>
                    <circle
                      className="corner-marker bottom-right"
                      cx={(pixelCorners.bottomRight.x / imageSize.width) * displaySize.width}
                      cy={(pixelCorners.bottomRight.y / imageSize.height) * displaySize.height}
                      r={7}
                    />
                    <text
                      x={(pixelCorners.bottomRight.x / imageSize.width) * displaySize.width + 10}
                      y={(pixelCorners.bottomRight.y / imageSize.height) * displaySize.height - 10}
                    >
                      BR
                    </text>
                  </g>
                )}

                {polygons
                  .filter((polygon) => polygon.id === selectedPolygonId)
                  .flatMap((polygon) =>
                    polygon.points.map((point, index) => (
                      <circle
                        key={`${polygon.id}-${index}`}
                        className="vertex"
                        cx={(point.x / imageSize.width) * displaySize.width}
                        cy={(point.y / imageSize.height) * displaySize.height}
                        r={5}
                        onMouseDown={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          setDragState({
                            polygonId: polygon.id,
                            pointIndex: index,
                          })
                        }}
                      />
                    )),
                  )}
              </svg>
            </div>
          </div>
        )}
        <canvas ref={processCanvasRef} className="hidden-canvas" />
      </section>

      <section className="card list-card">
        <h2>Detected polygons</h2>
        <p className="muted shortcut-hint">
          Shortcuts: X toggle selected polygon, Esc clear selection.
        </p>
        {polygons.length === 0 ? (
          <p className="muted">No polygons detected yet.</p>
        ) : (
          <ul>
            {polygons.map((polygon) => (
              <li key={polygon.id} className={selectedPolygon?.id === polygon.id ? 'selected-item' : ''}>
                <label>
                  <input
                    type="checkbox"
                    checked={polygon.enabled}
                    onChange={() => togglePolygon(polygon.id)}
                  />
                  <span>
                    Polygon #{polygon.id} - {polygon.points.length} vertices - area {Math.round(polygon.area)} px
                  </span>
                </label>
                <button type="button" onClick={() => setSelectedPolygonId(polygon.id)}>
                  {selectedPolygon?.id === polygon.id ? 'Selected' : 'Select'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}

export default App
