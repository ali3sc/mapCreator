import type { MouseEvent, RefObject } from 'react'
import type { CornerKey, DragState, PixelCorners, Point, Polygon } from '../types'

type Props = {
  imageUrl: string | null
  imageSize: { width: number; height: number }
  displaySize: { width: number; height: number }
  activeCornerPick: CornerKey | null
  pixelCorners: PixelCorners
  polygons: Polygon[]
  selectedPolygonId: number | null
  stageRef: RefObject<HTMLDivElement | null>
  imageRef: RefObject<HTMLImageElement | null>
  processCanvasRef: RefObject<HTMLCanvasElement | null>
  onImageLoaded: () => void
  onOverlayClick: (event: MouseEvent<SVGSVGElement>) => void
  onSelectPolygon: (polygonId: number) => void
  onSetDragState: (state: DragState) => void
  convertPolygonToSvgPoints: (points: Point[]) => string
}

export function MapStage({
  imageUrl,
  imageSize,
  displaySize,
  activeCornerPick,
  pixelCorners,
  polygons,
  selectedPolygonId,
  stageRef,
  imageRef,
  processCanvasRef,
  onImageLoaded,
  onOverlayClick,
  onSelectPolygon,
  onSetDragState,
  convertPolygonToSvgPoints,
}: Props) {
  const cornerMeta: Record<CornerKey, { label: string; className: string }> = {
    topLeft: { label: 'TL', className: 'top-left' },
    topRight: { label: 'TR', className: 'top-right' },
    bottomRight: { label: 'BR', className: 'bottom-right' },
    bottomLeft: { label: 'BL', className: 'bottom-left' },
  }

  return (
    <section className="panel stage-panel">
      <h2>Preview and Edit</h2>
      {!imageUrl ? (
        <p className="muted">Upload an image to preview polygons.</p>
      ) : (
        <div className="stage-wrap">
          <div className="stage" ref={stageRef}>
            <img
              ref={imageRef}
              src={imageUrl}
              alt="Uploaded floorplan"
              onLoad={onImageLoaded}
              draggable={false}
            />
            <svg
              width={displaySize.width}
              height={displaySize.height}
              className={`overlay ${activeCornerPick ? 'crosshair' : ''}`}
              onClick={onOverlayClick}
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
                    onSelectPolygon(polygon.id)
                  }}
                />
              ))}

              {(Object.keys(cornerMeta) as CornerKey[]).map((cornerKey) => {
                const point = pixelCorners[cornerKey]
                if (!point) {
                  return null
                }
                const x = (point.x / imageSize.width) * displaySize.width
                const y = (point.y / imageSize.height) * displaySize.height
                return (
                  <g key={cornerKey}>
                    <circle className={`corner-marker ${cornerMeta[cornerKey].className}`} cx={x} cy={y} r={7} />
                    <text x={x + 10} y={y - 10}>
                      {cornerMeta[cornerKey].label}
                    </text>
                  </g>
                )
              })}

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
                        onSetDragState({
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
  )
}
