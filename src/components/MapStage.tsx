import type { MouseEvent, RefObject } from "react";
import type {
  CornerKey,
  DragState,
  PixelCorners,
  Point,
  Polygon,
  TextPoint,
} from "../types";

type Props = {
  imageUrl: string | null;
  imageSize: { width: number; height: number };
  displaySize: { width: number; height: number };
  zoom: number;
  activeCornerPick: CornerKey | null;
  pixelCorners: PixelCorners;
  polygons: Polygon[];
  textPoints: TextPoint[];
  selectedPolygonId: number | null;
  selectedPolygonIds: number[];
  selectedTextPointId: number | null;
  stageRef: RefObject<HTMLDivElement | null>;
  imageRef: RefObject<HTMLImageElement | null>;
  processCanvasRef: RefObject<HTMLCanvasElement | null>;
  onImageLoaded: () => void;
  onOverlayClick: (event: MouseEvent<SVGSVGElement>) => void;
  onOverlayMouseDown: (event: MouseEvent<SVGSVGElement>) => void;
  onOverlayMouseMove: (event: MouseEvent<SVGSVGElement>) => void;
  onOverlayMouseUp: (event: MouseEvent<SVGSVGElement>) => void;
  onSelectPolygon: (polygonId: number, additive: boolean) => void;
  onSelectTextPoint: (textPointId: number) => void;
  onSetDragState: (state: DragState) => void;
  onZoomChange: (value: number) => void;
  convertPolygonToSvgPoints: (points: Point[]) => string;
  drawRectMode: boolean;
  drawRectDraft: { x: number; y: number; width: number; height: number } | null;
};

export function MapStage({
  imageUrl,
  imageSize,
  displaySize,
  zoom,
  activeCornerPick,
  pixelCorners,
  polygons,
  textPoints,
  selectedPolygonId,
  selectedPolygonIds,
  selectedTextPointId,
  stageRef,
  imageRef,
  processCanvasRef,
  onImageLoaded,
  onOverlayClick,
  onOverlayMouseDown,
  onOverlayMouseMove,
  onOverlayMouseUp,
  onSelectPolygon,
  onSelectTextPoint,
  onSetDragState,
  onZoomChange,
  convertPolygonToSvgPoints,
  drawRectMode,
  drawRectDraft,
}: Props) {
  const clampValue = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, min), max);

  const imageArea = Math.max(1, imageSize.width * imageSize.height);
  // Keep overlay affordances readable across zoom levels.
  const overlayScale = clampValue(1 / Math.max(zoom, 0.25), 0.65, 1.75);

  const getPolygonStrokeWidth = (polygonArea: number) => {
    const areaRatio = polygonArea / imageArea;
    const baseWidth =
      areaRatio < 0.0008
        ? 0.9
        : areaRatio < 0.003
          ? 1.2
          : areaRatio < 0.01
            ? 1.6
            : 2.1;
    return clampValue(baseWidth * overlayScale, 0.75, 3.2);
  };

  const cornerRadius = clampValue(7 * overlayScale, 4, 12);
  const cornerLabelFontSize = clampValue(12 * overlayScale, 9, 18);
  const cornerLabelStroke = clampValue(3 * overlayScale, 1.5, 5);
  const cornerLabelOffset = clampValue(10 * overlayScale, 6, 18);
  const vertexRadius = clampValue(5 * overlayScale, 3, 9);
  const vertexStrokeWidth = clampValue(2 * overlayScale, 1, 4);
  const textPointRadius = clampValue(4.5 * overlayScale, 2.5, 7);
  const textPointLabelFontSize = clampValue(11 * overlayScale, 8, 16);

  const cornerMeta: Record<CornerKey, { label: string; className: string }> = {
    topLeft: { label: "TL", className: "top-left" },
    topRight: { label: "TR", className: "top-right" },
    bottomRight: { label: "BR", className: "bottom-right" },
    bottomLeft: { label: "BL", className: "bottom-left" },
  };

  return (
    <section className="panel stage-panel">
      <div className="stage-header">
        <h2>Preview and Edit</h2>
        <div className="zoom-controls">
          <button
            type="button"
            onClick={() => onZoomChange(Math.max(0.25, zoom - 0.25))}
          >
            -
          </button>
          <input
            type="range"
            min={0.25}
            max={4}
            step={0.05}
            value={zoom}
            onChange={(event) => onZoomChange(Number(event.target.value))}
          />
          <button
            type="button"
            onClick={() => onZoomChange(Math.min(4, zoom + 0.25))}
          >
            +
          </button>
          <button type="button" onClick={() => onZoomChange(1)}>
            100%
          </button>
          <span>{Math.round(zoom * 100)}%</span>
        </div>
      </div>
      {!imageUrl ? (
        <p className="muted">Upload an image to preview polygons.</p>
      ) : (
        <div className="stage-wrap stage-scroll">
          <div className="stage-zoom" style={{ transform: `scale(${zoom})` }}>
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
                className={`overlay ${activeCornerPick ? "crosshair" : ""}`}
                onClick={onOverlayClick}
                onMouseDown={onOverlayMouseDown}
                onMouseMove={onOverlayMouseMove}
                onMouseUp={onOverlayMouseUp}
              >
                {polygons.map((polygon) => (
                  <polygon
                    key={polygon.id}
                    points={convertPolygonToSvgPoints(polygon.points)}
                    className={[
                      "shape",
                      selectedPolygonIds.includes(polygon.id) ? "selected" : "",
                      polygon.enabled ? "" : "disabled",
                    ]
                      .join(" ")
                      .trim()}
                    style={{ strokeWidth: getPolygonStrokeWidth(polygon.area) }}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelectPolygon(
                        polygon.id,
                        event.shiftKey || event.metaKey || event.ctrlKey,
                      );
                    }}
                  />
                ))}

                {textPoints.map((textPoint) => {
                  const x =
                    (textPoint.point.x / imageSize.width) * displaySize.width;
                  const y =
                    (textPoint.point.y / imageSize.height) * displaySize.height;
                  const isSelected = textPoint.id === selectedTextPointId;
                  return (
                    <g key={`text-point-${textPoint.id}`}>
                      <circle
                        cx={x}
                        cy={y}
                        r={textPointRadius}
                        style={{
                          fill: textPoint.enabled
                            ? isSelected
                              ? "#f59e0b"
                              : "#ef4444"
                            : "#9ca3af",
                          stroke: "#ffffff",
                          strokeWidth: isSelected ? 2.5 : 1.5,
                          cursor: "pointer",
                          opacity: textPoint.enabled ? 1 : 0.5,
                        }}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectTextPoint(textPoint.id);
                        }}
                      />
                      <text
                        x={x + textPointRadius + 2}
                        y={y - textPointRadius - 2}
                        style={{
                          fontSize: `${textPointLabelFontSize}px`,
                          strokeWidth: "2px",
                          opacity: isSelected
                            ? textPoint.enabled
                              ? 1
                              : 0.7
                            : 0,
                          pointerEvents: "none",
                        }}
                      >
                        {textPoint.title}
                      </text>
                    </g>
                  );
                })}

                {drawRectMode && drawRectDraft ? (
                  <rect
                    x={(drawRectDraft.x / imageSize.width) * displaySize.width}
                    y={
                      (drawRectDraft.y / imageSize.height) * displaySize.height
                    }
                    width={
                      (drawRectDraft.width / imageSize.width) *
                      displaySize.width
                    }
                    height={
                      (drawRectDraft.height / imageSize.height) *
                      displaySize.height
                    }
                    fill="rgba(59, 130, 246, 0.12)"
                    stroke="#3b82f6"
                    strokeWidth={1.5}
                    strokeDasharray="6 4"
                  />
                ) : null}

                {(Object.keys(cornerMeta) as CornerKey[]).map((cornerKey) => {
                  const point = pixelCorners[cornerKey];
                  if (!point) {
                    return null;
                  }
                  const x = (point.x / imageSize.width) * displaySize.width;
                  const y = (point.y / imageSize.height) * displaySize.height;
                  return (
                    <g key={cornerKey}>
                      <circle
                        className={`corner-marker ${cornerMeta[cornerKey].className}`}
                        cx={x}
                        cy={y}
                        r={cornerRadius}
                      />
                      <text
                        x={x + cornerLabelOffset}
                        y={y - cornerLabelOffset}
                        style={{
                          fontSize: `${cornerLabelFontSize}px`,
                          strokeWidth: `${cornerLabelStroke}px`,
                        }}
                      >
                        {cornerMeta[cornerKey].label}
                      </text>
                    </g>
                  );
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
                        r={vertexRadius}
                        style={{ strokeWidth: vertexStrokeWidth }}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          onSetDragState({
                            polygonId: polygon.id,
                            pointIndex: index,
                          });
                        }}
                      />
                    )),
                  )}
              </svg>
            </div>
          </div>
        </div>
      )}
      <canvas ref={processCanvasRef} className="hidden-canvas" />
    </section>
  );
}
