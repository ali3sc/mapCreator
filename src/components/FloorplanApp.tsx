import { useEffect, useMemo, useRef, useState } from "react";
import cv from "@techstark/opencv-js";
import { GeoJsonMapEditor } from "./GeoJsonMapEditor";
import { GeoReferenceFloorPlan } from "./GeoReferenceFloorPlan";
import { MapStage } from "./MapStage";
import { PolygonList } from "./PolygonList";
import { SettingsPanel } from "./SettingsPanel";
import {
  detectPolygonsFromImageByColor,
  detectPolygonsFromImageByEdge,
  detectTextPointInRegionFromImage,
} from "../detection";
import {
  findBestSvgTextCandidate,
  parseSvgDetectionFromString,
} from "../svgDetection";
import type {
  CornerKey,
  DetectionSettings,
  DragState,
  GeoCorners,
  GeoJsonFeatureCollection,
  NumericGeoCorners,
  PixelCorners,
  Point,
  Polygon,
  SourceKind,
  SvgDetectionResult,
  TextPoint,
} from "../types";
import { clamp, isFiniteNumber, isTypingElement, toNumber } from "../utils";
import "../App.css";

const DEFAULT_SETTINGS: DetectionSettings = {
  detectionMode: "color",
  polygonShapeMode: "boundingBox",
  floodFillPreprocessEnabled: false,
  minArea: 600,
  cannyLow: 70,
  cannyHigh: 180,
  minSaturation: 25,
  minBackgroundDiff: 14,
  minExtent: 0.2,
  maxComplexity: 22,
  textDentConcavityMax: 0.16,
  textNotchCloseIterations: 1,
  textHoleFillMinArea: 60,
  textHoleFillAreaMultiplier: 2,
};

const DEFAULT_GEO_CORNERS: GeoCorners = {
  topLeft: { lat: "", lon: "" },
  topRight: { lat: "", lon: "" },
  bottomRight: { lat: "", lon: "" },
  bottomLeft: { lat: "", lon: "" },
};

const STORAGE_KEYS = {
  geoCorners: "mapCreator.geoCorners.v1",
  pixelCorners: "mapCreator.pixelCorners.v1",
  detectionSettings: "mapCreator.detectionSettings.v1",
  rotationInput: "mapCreator.rotationInput.v1",
  stageZoom: "mapCreator.stageZoom.v1",
} as const;

const CORNER_ORDER: CornerKey[] = [
  "topLeft",
  "topRight",
  "bottomRight",
  "bottomLeft",
];
const MAX_DETECTION_DIMENSION = 2200;
const DEFAULT_PIXEL_CORNERS: PixelCorners = {
  topLeft: null,
  topRight: null,
  bottomRight: null,
  bottomLeft: null,
};

const solveLinearSystem = (matrix: number[][], vector: number[]) => {
  const size = vector.length;
  const augmented = matrix.map((row, rowIndex) => [...row, vector[rowIndex]]);

  for (let pivot = 0; pivot < size; pivot += 1) {
    let maxRow = pivot;
    for (let row = pivot + 1; row < size; row += 1) {
      if (
        Math.abs(augmented[row][pivot]) > Math.abs(augmented[maxRow][pivot])
      ) {
        maxRow = row;
      }
    }

    if (Math.abs(augmented[maxRow][pivot]) < 1e-10) {
      return null;
    }

    [augmented[pivot], augmented[maxRow]] = [
      augmented[maxRow],
      augmented[pivot],
    ];
    const pivotValue = augmented[pivot][pivot];

    for (let col = pivot; col <= size; col += 1) {
      augmented[pivot][col] /= pivotValue;
    }

    for (let row = 0; row < size; row += 1) {
      if (row === pivot) {
        continue;
      }
      const factor = augmented[row][pivot];
      for (let col = pivot; col <= size; col += 1) {
        augmented[row][col] -= factor * augmented[pivot][col];
      }
    }
  }

  return augmented.map((row) => row[size]);
};

const pointInPolygon = (x: number, y: number, polygon: Point[]) => {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersects =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
};

const pointToSegmentDistanceSq = (
  point: Point,
  segmentStart: Point,
  segmentEnd: Point,
) => {
  const vx = segmentEnd.x - segmentStart.x;
  const vy = segmentEnd.y - segmentStart.y;
  const wx = point.x - segmentStart.x;
  const wy = point.y - segmentStart.y;
  const segmentLengthSq = vx * vx + vy * vy;
  if (segmentLengthSq <= Number.EPSILON) {
    const dx = point.x - segmentStart.x;
    const dy = point.y - segmentStart.y;
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / segmentLengthSq));
  const projX = segmentStart.x + t * vx;
  const projY = segmentStart.y + t * vy;
  const dx = point.x - projX;
  const dy = point.y - projY;
  return dx * dx + dy * dy;
};

const pointToPolygonEdgeDistanceSq = (point: Point, polygon: Point[]) => {
  if (polygon.length < 2) {
    return Number.POSITIVE_INFINITY;
  }
  let minDistanceSq = Number.POSITIVE_INFINITY;
  for (let index = 0; index < polygon.length; index += 1) {
    const start = polygon[index];
    const end = polygon[(index + 1) % polygon.length];
    const distanceSq = pointToSegmentDistanceSq(point, start, end);
    if (distanceSq < minDistanceSq) {
      minDistanceSq = distanceSq;
    }
  }
  return minDistanceSq;
};

const computePolygonArea = (points: Point[]) => {
  if (points.length < 3) {
    return 0;
  }
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    sum += current.x * next.y - next.x * current.y;
  }
  return Math.abs(sum) / 2;
};

const computeConvexHull = (points: Point[]) => {
  const unique = new Map<string, Point>();
  points.forEach((point) => {
    const key = `${Math.round(point.x * 1000)}:${Math.round(point.y * 1000)}`;
    if (!unique.has(key)) {
      unique.set(key, point);
    }
  });
  const sorted = [...unique.values()].sort((left, right) =>
    left.x === right.x ? left.y - right.y : left.x - right.x,
  );
  if (sorted.length <= 3) {
    return sorted;
  }
  const cross = (origin: Point, a: Point, b: Point) =>
    (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
  const lower: Point[] = [];
  for (const point of sorted) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0
    ) {
      lower.pop();
    }
    lower.push(point);
  }
  const upper: Point[] = [];
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const point = sorted[index];
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0
    ) {
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
};

const rgbToHex = (r: number, g: number, b: number) =>
  `#${[r, g, b]
    .map((channel) =>
      Math.max(0, Math.min(255, Math.round(channel)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

const loadPersistedJson = <T,>(key: string, fallback: T): T => {
  if (typeof window === "undefined") {
    return fallback;
  }
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      return fallback;
    }
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

const loadPersistedNumber = (key: string, fallback: number) => {
  if (typeof window === "undefined") {
    return fallback;
  }
  const raw = window.localStorage.getItem(key);
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
};

const loadDetectionSettings = () => {
  const persisted = loadPersistedJson<Partial<DetectionSettings>>(
    STORAGE_KEYS.detectionSettings,
    {},
  );
  return { ...DEFAULT_SETTINGS, ...persisted };
};

const isPointLike = (value: unknown): value is Point => {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as { x?: unknown; y?: unknown };
  return (
    typeof candidate.x === "number" &&
    Number.isFinite(candidate.x) &&
    typeof candidate.y === "number" &&
    Number.isFinite(candidate.y)
  );
};

const loadPixelCorners = (): PixelCorners => {
  const persisted = loadPersistedJson<Record<CornerKey, unknown>>(
    STORAGE_KEYS.pixelCorners,
    DEFAULT_PIXEL_CORNERS,
  );
  return {
    topLeft: isPointLike(persisted.topLeft) ? persisted.topLeft : null,
    topRight: isPointLike(persisted.topRight) ? persisted.topRight : null,
    bottomRight: isPointLike(persisted.bottomRight)
      ? persisted.bottomRight
      : null,
    bottomLeft: isPointLike(persisted.bottomLeft) ? persisted.bottomLeft : null,
  };
};

export function FloorplanApp() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const processCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cvReady, setCvReady] = useState(false);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageName, setImageName] = useState("");
  const [sourceKind, setSourceKind] = useState<SourceKind>("bitmap");
  const [svgDetection, setSvgDetection] = useState<SvgDetectionResult | null>(
    null,
  );
  const [svgPolygonStyles, setSvgPolygonStyles] = useState<
    Record<number, { fill: string | null; stroke: string | null }>
  >({});
  const [rotationDegrees, setRotationDegrees] = useState(0);
  const [rotationInput, setRotationInput] = useState(() =>
    loadPersistedNumber(STORAGE_KEYS.rotationInput, 0),
  );
  const [stageZoom, setStageZoom] = useState(() =>
    clamp(loadPersistedNumber(STORAGE_KEYS.stageZoom, 1), 0.25, 4),
  );
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  const [displaySize, setDisplaySize] = useState({ width: 0, height: 0 });
  const [activeCornerPick, setActiveCornerPick] = useState<CornerKey | null>(
    null,
  );
  const [pixelCorners, setPixelCorners] =
    useState<PixelCorners>(loadPixelCorners);
  const [geoCorners, setGeoCorners] = useState<GeoCorners>(() =>
    loadPersistedJson(STORAGE_KEYS.geoCorners, DEFAULT_GEO_CORNERS),
  );
  const [settings, setSettings] = useState<DetectionSettings>(
    loadDetectionSettings,
  );
  const [polygons, setPolygons] = useState<Polygon[]>([]);
  const [textPoints, setTextPoints] = useState<TextPoint[]>([]);
  const [selectedPolygonId, setSelectedPolygonId] = useState<number | null>(
    null,
  );
  const [selectedPolygonIds, setSelectedPolygonIds] = useState<number[]>([]);
  const [selectedTextPointId, setSelectedTextPointId] = useState<number | null>(
    null,
  );
  const [drawRectMode, setDrawRectMode] = useState(false);
  const [drawRectStart, setDrawRectStart] = useState<Point | null>(null);
  const [drawRectDraft, setDrawRectDraft] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [dragState, setDragState] = useState<DragState>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const [status, setStatus] = useState("Upload an image or SVG to start.");
  const [editorGeoJson, setEditorGeoJson] =
    useState<GeoJsonFeatureCollection | null>(null);
  const [isGeoReferenceFloorPlanOpen, setIsGeoReferenceFloorPlanOpen] =
    useState(false);

  const cvModule = cv as typeof cv & { onRuntimeInitialized?: () => void };

  useEffect(() => {
    if (typeof cvModule.getBuildInformation === "function") {
      setCvReady(true);
      return;
    }
    cvModule.onRuntimeInitialized = () => setCvReady(true);
  }, [cvModule]);

  useEffect(() => {
    return () => {
      if (imageUrl) {
        URL.revokeObjectURL(imageUrl);
      }
    };
  }, [imageUrl]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        STORAGE_KEYS.geoCorners,
        JSON.stringify(geoCorners),
      );
    }
  }, [geoCorners]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        STORAGE_KEYS.pixelCorners,
        JSON.stringify(pixelCorners),
      );
    }
  }, [pixelCorners]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        STORAGE_KEYS.detectionSettings,
        JSON.stringify(settings),
      );
    }
  }, [settings]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        STORAGE_KEYS.rotationInput,
        String(rotationInput),
      );
    }
  }, [rotationInput]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEYS.stageZoom, String(stageZoom));
    }
  }, [stageZoom]);

  useEffect(() => {
    const updateDisplaySize = () => {
      if (!imageRef.current) {
        return;
      }
      const rect = imageRef.current.getBoundingClientRect();
      setDisplaySize({
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      });
    };
    updateDisplaySize();
    window.addEventListener("resize", updateDisplaySize);
    return () => window.removeEventListener("resize", updateDisplaySize);
  }, [imageUrl, imageSize.width, imageSize.height]);

  useEffect(() => {
    if (
      !dragState ||
      !stageRef.current ||
      imageSize.width === 0 ||
      imageSize.height === 0
    ) {
      return;
    }
    const handleMouseMove = (event: MouseEvent) => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }
      const normalizedX = clamp((event.clientX - rect.left) / rect.width, 0, 1);
      const normalizedY = clamp((event.clientY - rect.top) / rect.height, 0, 1);
      const x = normalizedX * imageSize.width;
      const y = normalizedY * imageSize.height;
      setPolygons((previous) =>
        previous.map((polygon) =>
          polygon.id !== dragState.polygonId
            ? polygon
            : {
                ...polygon,
                points: polygon.points.map((point, index) =>
                  index === dragState.pointIndex ? { x, y } : point,
                ),
              },
        ),
      );
    };
    const handleMouseUp = () => setDragState(null);
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [dragState, imageSize.width, imageSize.height]);

  useEffect(() => {
    const handleShortcuts = (event: KeyboardEvent) => {
      if (isTypingElement(event.target)) {
        return;
      }
      if (event.key === "Escape") {
        setSelectedPolygonId(null);
        setSelectedPolygonIds([]);
        setSelectedTextPointId(null);
        setDrawRectMode(false);
        setDrawRectStart(null);
        setDrawRectDraft(null);
        return;
      }
      if (event.key.toLowerCase() === "r") {
        event.preventDefault();
        const enable = !drawRectMode;
        setDrawRectMode(enable);
        setDrawRectStart(null);
        setDrawRectDraft(null);
        setSelectedPolygonId(null);
        setSelectedPolygonIds([]);
        setSelectedTextPointId(null);
        setStatus(
          enable
            ? "Rectangle text mode enabled. Drag on the image to OCR a region."
            : "Rectangle text mode disabled.",
        );
        return;
      }
      if (event.key.toLowerCase() === "t" && selectedPolygonId) {
        event.preventDefault();
        detectTextInSelectedPolygon();
        return;
      }
      if (!selectedPolygonId && !selectedTextPointId) {
        return;
      }
      if (event.key.toLowerCase() === "x") {
        event.preventDefault();
        if (selectedPolygonId) {
          setPolygons((previous) =>
            previous.map((polygon) =>
              polygon.id === selectedPolygonId
                ? { ...polygon, enabled: !polygon.enabled }
                : polygon,
            ),
          );
        } else if (selectedTextPointId) {
          setTextPoints((previous) =>
            previous.map((textPoint) =>
              textPoint.id === selectedTextPointId
                ? { ...textPoint, enabled: !textPoint.enabled }
                : textPoint,
            ),
          );
        }
        setSelectedPolygonId(null);
        setSelectedPolygonIds([]);
        setSelectedTextPointId(null);
      }
    };
    window.addEventListener("keydown", handleShortcuts);
    return () => window.removeEventListener("keydown", handleShortcuts);
  }, [
    selectedPolygonId,
    selectedTextPointId,
    drawRectMode,
    setSelectedPolygonId,
  ]);

  const validGeoCorners = useMemo<NumericGeoCorners | null>(() => {
    const topLat = toNumber(geoCorners.topLeft.lat);
    const topLon = toNumber(geoCorners.topLeft.lon);
    const topRightLat = toNumber(geoCorners.topRight.lat);
    const topRightLon = toNumber(geoCorners.topRight.lon);
    const bottomLat = toNumber(geoCorners.bottomRight.lat);
    const bottomLon = toNumber(geoCorners.bottomRight.lon);
    const bottomLeftLat = toNumber(geoCorners.bottomLeft.lat);
    const bottomLeftLon = toNumber(geoCorners.bottomLeft.lon);

    if (
      ![
        topLat,
        topLon,
        topRightLat,
        topRightLon,
        bottomLat,
        bottomLon,
        bottomLeftLat,
        bottomLeftLon,
      ].every(isFiniteNumber)
    ) {
      return null;
    }
    return {
      topLeft: { lat: topLat, lon: topLon },
      topRight: { lat: topRightLat, lon: topRightLon },
      bottomRight: { lat: bottomLat, lon: bottomLon },
      bottomLeft: { lat: bottomLeftLat, lon: bottomLeftLon },
    };
  }, [geoCorners]);

  const canExport =
    polygons.some((polygon) => polygon.enabled) &&
    Boolean(pixelCorners.topLeft) &&
    Boolean(pixelCorners.topRight) &&
    Boolean(pixelCorners.bottomRight) &&
    Boolean(pixelCorners.bottomLeft) &&
    Boolean(validGeoCorners);

  const toImagePointFromMouse = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || imageSize.width === 0 || imageSize.height === 0) {
      return null;
    }
    return {
      x: clamp((clientX - rect.left) / rect.width, 0, 1) * imageSize.width,
      y: clamp((clientY - rect.top) / rect.height, 0, 1) * imageSize.height,
    };
  };

  const convertPolygonToSvgPoints = (points: Point[]) =>
    points
      .map((point) => {
        if (
          imageSize.width === 0 ||
          imageSize.height === 0 ||
          displaySize.width === 0 ||
          displaySize.height === 0
        ) {
          return "0,0";
        }
        const x = (point.x / imageSize.width) * displaySize.width;
        const y = (point.y / imageSize.height) * displaySize.height;
        return `${x},${y}`;
      })
      .join(" ");

  const handleImageUpload = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    const isSvg =
      file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg");
    let parsedSvg: SvgDetectionResult | null = null;
    if (isSvg) {
      try {
        parsedSvg = parseSvgDetectionFromString(await file.text());
      } catch (error) {
        const message =
          error instanceof Error && error.message
            ? error.message
            : "SVG parsing failed.";
        setStatus(`Could not load SVG: ${message}`);
        return;
      }
    }
    const objectUrl = URL.createObjectURL(file);
    setImageUrl((previous) => {
      if (previous) {
        URL.revokeObjectURL(previous);
      }
      return objectUrl;
    });
    setImageName(file.name);
    setSourceKind(isSvg ? "svg" : "bitmap");
    setSvgDetection(parsedSvg);
    setSvgPolygonStyles({});
    if (parsedSvg) {
      setImageSize({
        width: Math.max(1, Math.round(parsedSvg.width)),
        height: Math.max(1, Math.round(parsedSvg.height)),
      });
    } else {
      setImageSize({ width: 0, height: 0 });
    }
    setDisplaySize({ width: 0, height: 0 });
    setRotationDegrees(0);
    setRotationInput(0);
    setStageZoom(1);
    setEditorGeoJson(null);
    setPolygons([]);
    setTextPoints([]);
    setSelectedPolygonId(null);
    setSelectedPolygonIds([]);
    setSelectedTextPointId(null);
    setDrawRectMode(false);
    setDrawRectStart(null);
    setDrawRectDraft(null);
    setPixelCorners(DEFAULT_PIXEL_CORNERS);
    setStatus(
      isSvg
        ? parsedSvg && parsedSvg.warnings.length > 0
          ? `SVG loaded (${parsedSvg.warnings.length} warning(s)). Pick all four calibration corners, then detect polygons.`
          : "SVG loaded. Pick all four calibration corners, then detect polygons."
        : "Image loaded. Pick all four calibration corners.",
    );
  };

  const rotateImage = async (deltaDegrees: number) => {
    const image = imageRef.current;
    if (!image || image.naturalWidth === 0 || image.naturalHeight === 0) {
      setStatus("Load an image before rotating.");
      return;
    }

    if (Math.abs(deltaDegrees) < 1e-6) {
      setStatus("Rotation is 0°. Adjust slider/value, then apply.");
      return;
    }

    const sourceWidth = image.naturalWidth;
    const sourceHeight = image.naturalHeight;
    const radians = (deltaDegrees * Math.PI) / 180;
    const absCos = Math.abs(Math.cos(radians));
    const absSin = Math.abs(Math.sin(radians));
    const targetWidth = Math.ceil(sourceWidth * absCos + sourceHeight * absSin);
    const targetHeight = Math.ceil(
      sourceWidth * absSin + sourceHeight * absCos,
    );

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      setStatus("Could not initialize rotation canvas.");
      return;
    }

    context.translate(targetWidth / 2, targetHeight / 2);
    context.rotate(radians);
    context.drawImage(
      image,
      -sourceWidth / 2,
      -sourceHeight / 2,
      sourceWidth,
      sourceHeight,
    );

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((nextBlob) => resolve(nextBlob), "image/png");
    });

    if (!blob) {
      setStatus("Image rotation failed.");
      return;
    }

    const nextUrl = URL.createObjectURL(blob);
    setImageUrl((previous) => {
      if (previous) {
        URL.revokeObjectURL(previous);
      }
      return nextUrl;
    });
    setImageSize({ width: 0, height: 0 });
    setDisplaySize({ width: 0, height: 0 });
    setSourceKind("bitmap");
    setSvgDetection(null);
    setSvgPolygonStyles({});
    setRotationDegrees((previous) => {
      const next = previous + deltaDegrees;
      return ((next % 360) + 360) % 360;
    });
    setRotationInput(0);
    setStageZoom(1);
    setEditorGeoJson(null);
    setPixelCorners(DEFAULT_PIXEL_CORNERS);
    setPolygons([]);
    setTextPoints([]);
    setSelectedPolygonId(null);
    setSelectedPolygonIds([]);
    setSelectedTextPointId(null);
    setDrawRectMode(false);
    setDrawRectStart(null);
    setDrawRectDraft(null);
    setActiveCornerPick(null);
    setStatus(
      "Image rotated. Re-pick calibration corners, then detect polygons again.",
    );
  };

  const handleRotationInputChange = (value: number) => {
    const safeValue = Number.isFinite(value)
      ? Math.min(180, Math.max(-180, value))
      : 0;
    setRotationInput(safeValue);
  };

  const handleStageZoomChange = (value: number) => {
    const safeValue = Number.isFinite(value)
      ? Math.max(0.25, Math.min(4, value))
      : 1;
    setStageZoom(safeValue);
  };

  const handleImageLoaded = () => {
    if (!imageRef.current) {
      return;
    }
    const loadedWidth =
      sourceKind === "svg" && svgDetection
        ? svgDetection.width
        : imageRef.current.naturalWidth;
    const loadedHeight =
      sourceKind === "svg" && svgDetection
        ? svgDetection.height
        : imageRef.current.naturalHeight;
    setImageSize({
      width: loadedWidth,
      height: loadedHeight,
    });
    const rect = imageRef.current.getBoundingClientRect();
    setDisplaySize({
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
  };

  const handleOverlayClick = (event: React.MouseEvent<SVGSVGElement>) => {
    if (drawRectMode) {
      return;
    }
    if (!activeCornerPick) {
      return;
    }
    const point = toImagePointFromMouse(event.clientX, event.clientY);
    if (!point) {
      return;
    }
    setPixelCorners((previous) => ({ ...previous, [activeCornerPick]: point }));
    setActiveCornerPick(null);
  };

  const getPolygonCenter = (polygon: Polygon): Point => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const point of polygon.points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
    return {
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
    };
  };

  const getSelectionPolygonPoints = () => {
    if (
      !pixelCorners.topLeft ||
      !pixelCorners.topRight ||
      !pixelCorners.bottomRight ||
      !pixelCorners.bottomLeft
    ) {
      return null;
    }
    return [
      pixelCorners.topLeft,
      pixelCorners.topRight,
      pixelCorners.bottomRight,
      pixelCorners.bottomLeft,
    ];
  };

  const detectTextInRegion = async ({
    regionPoints,
    outputPoint,
    polygonId,
    sourceLabel,
  }: {
    regionPoints: Point[];
    outputPoint: Point;
    polygonId: number | null;
    sourceLabel: string;
  }) => {
    if (sourceKind === "svg") {
      if (!svgDetection) {
        setStatus("SVG data is unavailable. Re-upload the SVG and try again.");
        return;
      }
      setIsDetecting(true);
      setStatus(`Detecting text in ${sourceLabel}...`);
      try {
        const widthLimit = Math.max(1, imageSize.width || svgDetection.width);
        const heightLimit = Math.max(
          1,
          imageSize.height || svgDetection.height,
        );
        const selectionPolygon = getSelectionPolygonPoints();
        const textPool = selectionPolygon
          ? svgDetection.textNodes.filter((node) =>
              pointInPolygon(node.point.x, node.point.y, selectionPolygon),
            )
          : svgDetection.textNodes;
        const candidate = findBestSvgTextCandidate(regionPoints, textPool);
        if (!candidate?.value) {
          setStatus(`No readable text found in ${sourceLabel}.`);
          return;
        }
        let nextSelectedId = 0;
        setTextPoints((previous) => {
          const nextId = Math.max(0, ...previous.map((item) => item.id)) + 1;
          nextSelectedId = nextId;
          const point = polygonId !== null ? outputPoint : candidate.point;
          const nextPoint: TextPoint = {
            id: nextId,
            point,
            title: candidate.value,
            confidence: 100,
            polygonId,
            bbox: {
              x: clamp(Math.round(point.x) - 1, 0, widthLimit - 1),
              y: clamp(Math.round(point.y) - 1, 0, heightLimit - 1),
              width: 3,
              height: 3,
            },
            enabled: true,
          };
          if (polygonId === null) {
            return [...previous, nextPoint];
          }
          const filtered = previous.filter(
            (item) => item.polygonId !== polygonId,
          );
          return [...filtered, nextPoint];
        });
        setSelectedTextPointId(nextSelectedId || null);
        setSelectedPolygonId(null);
        setSelectedPolygonIds([]);
        setStatus(`Detected text "${candidate.value}" in ${sourceLabel}.`);
      } catch (error) {
        console.error("SVG region text detection failed:", error);
        setStatus("Text detection failed for selected region.");
      } finally {
        setIsDetecting(false);
      }
      return;
    }

    if (!cvReady) {
      setStatus("OpenCV is still loading. Wait a moment and try again.");
      return;
    }
    if (!imageRef.current || !processCanvasRef.current) {
      setStatus("Upload an image first.");
      return;
    }
    if (
      imageSize.width <= 0 ||
      imageSize.height <= 0 ||
      imageRef.current.naturalWidth <= 0 ||
      imageRef.current.naturalHeight <= 0
    ) {
      setStatus("Image is still loading. Wait a moment, then try again.");
      return;
    }

    setIsDetecting(true);
    setStatus(`Detecting text in ${sourceLabel}...`);
    try {
      // TEMP: keep OCR at full resolution for testing.
      // const longestSide = Math.max(imageSize.width, imageSize.height);
      // const detectionScale =
      //   longestSide > MAX_DETECTION_DIMENSION
      //     ? MAX_DETECTION_DIMENSION / longestSide
      //     : 1;
      const detectionScale = 1;
      const detectionSize = {
        width: Math.max(1, Math.round(imageSize.width * detectionScale)),
        height: Math.max(1, Math.round(imageSize.height * detectionScale)),
      };
      const scaledRegionPoints =
        detectionScale < 1
          ? regionPoints.map((point) => ({
              x: point.x * detectionScale,
              y: point.y * detectionScale,
            }))
          : regionPoints;
      const scaledOutputPoint =
        detectionScale < 1
          ? {
              x: outputPoint.x * detectionScale,
              y: outputPoint.y * detectionScale,
            }
          : outputPoint;

      const detected = await detectTextPointInRegionFromImage({
        canvas: processCanvasRef.current!,
        image: imageRef.current!,
        imageSize: detectionSize,
        regionPoints: scaledRegionPoints,
        outputPoint: scaledOutputPoint,
        polygonId,
      });
      if (!detected) {
        setStatus(`No readable text found in ${sourceLabel}.`);
        return;
      }

      const inverseScale = detectionScale > 0 ? 1 / detectionScale : 1;
      const scaledTextPoint =
        detectionScale < 1
          ? {
              ...detected,
              point: {
                x: clamp(
                  Math.round(detected.point.x * inverseScale),
                  0,
                  imageSize.width - 1,
                ),
                y: clamp(
                  Math.round(detected.point.y * inverseScale),
                  0,
                  imageSize.height - 1,
                ),
              },
              bbox: {
                x: clamp(
                  Math.round(detected.bbox.x * inverseScale),
                  0,
                  imageSize.width - 1,
                ),
                y: clamp(
                  Math.round(detected.bbox.y * inverseScale),
                  0,
                  imageSize.height - 1,
                ),
                width: Math.max(
                  1,
                  Math.round(detected.bbox.width * inverseScale),
                ),
                height: Math.max(
                  1,
                  Math.round(detected.bbox.height * inverseScale),
                ),
              },
            }
          : detected;

      let nextSelectedId = 0;
      setTextPoints((previous) => {
        const nextId = Math.max(0, ...previous.map((item) => item.id)) + 1;
        nextSelectedId = nextId;
        const nextPoint = { ...scaledTextPoint, id: nextId };
        if (polygonId === null) {
          return [...previous, nextPoint];
        }
        const filtered = previous.filter(
          (item) => item.polygonId !== polygonId,
        );
        return [...filtered, nextPoint];
      });
      setSelectedTextPointId(nextSelectedId || null);
      setSelectedPolygonId(null);
      setSelectedPolygonIds([]);
      setStatus(`Detected text "${scaledTextPoint.title}" in ${sourceLabel}.`);
    } catch (error) {
      console.error("Region text detection failed:", error);
      setStatus("Text detection failed for selected region.");
    } finally {
      setIsDetecting(false);
    }
  };

  const detectTextInSelectedPolygon = () => {
    if (!selectedPolygonId) {
      setStatus("Select a polygon first, then press T.");
      return;
    }
    const polygon = polygons.find((item) => item.id === selectedPolygonId);
    if (!polygon) {
      setStatus("Selected polygon no longer exists.");
      return;
    }
    void detectTextInRegion({
      regionPoints: polygon.points,
      outputPoint: getPolygonCenter(polygon),
      polygonId: polygon.id,
      sourceLabel: "selected polygon",
    });
  };

  const handleOverlayMouseDown = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!drawRectMode || activeCornerPick) {
      return;
    }
    const point = toImagePointFromMouse(event.clientX, event.clientY);
    if (!point) {
      return;
    }
    event.preventDefault();
    setDrawRectStart(point);
    setDrawRectDraft({ x: point.x, y: point.y, width: 0, height: 0 });
  };

  const handleOverlayMouseMove = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!drawRectMode || !drawRectStart) {
      return;
    }
    const point = toImagePointFromMouse(event.clientX, event.clientY);
    if (!point) {
      return;
    }
    const x = Math.min(drawRectStart.x, point.x);
    const y = Math.min(drawRectStart.y, point.y);
    const width = Math.abs(point.x - drawRectStart.x);
    const height = Math.abs(point.y - drawRectStart.y);
    setDrawRectDraft({ x, y, width, height });
  };

  const handleOverlayMouseUp = () => {
    if (!drawRectMode || !drawRectStart || !drawRectDraft) {
      return;
    }
    const { x, y, width, height } = drawRectDraft;
    setDrawRectStart(null);
    setDrawRectDraft(null);
    if (width < 4 || height < 4) {
      setStatus("Rectangle too small. Drag a larger region.");
      return;
    }

    setDrawRectMode(false);
    const regionPoints: Point[] = [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
    ];
    void detectTextInRegion({
      regionPoints,
      outputPoint: { x: x + width / 2, y: y + height / 2 },
      polygonId: null,
      sourceLabel: "drawn rectangle",
    });
  };

  const detectPolygons = () => {
    if (sourceKind === "svg") {
      if (!svgDetection) {
        setStatus("SVG data is unavailable. Re-upload the SVG and try again.");
        return;
      }
      setIsDetecting(true);
      setStatus("Running polygon detection...");
      window.requestAnimationFrame(() => {
        try {
          const widthLimit = Math.max(1, imageSize.width || svgDetection.width);
          const heightLimit = Math.max(
            1,
            imageSize.height || svgDetection.height,
          );
          const selectionPolygon = getSelectionPolygonPoints();
          const normalized = svgDetection.polygons
            .map((candidate) => ({
              points: candidate.points,
              area: Math.abs(
                candidate.points.reduce((sum, point, index) => {
                  const next =
                    candidate.points[(index + 1) % candidate.points.length];
                  return sum + point.x * next.y - next.x * point.y;
                }, 0) / 2,
              ),
              fill: candidate.fill,
              stroke: candidate.stroke,
            }))
            .filter((candidate) => {
              if (candidate.points.length < 3 || candidate.area <= 1) {
                return false;
              }
              if (!selectionPolygon) {
                return true;
              }
              const center = getPolygonCenter({
                id: 0,
                points: candidate.points,
                area: candidate.area,
                enabled: true,
              });
              return pointInPolygon(center.x, center.y, selectionPolygon);
            })
            .sort((left, right) => right.area - left.area);
          const textPool = selectionPolygon
            ? svgDetection.textNodes.filter((node) =>
                pointInPolygon(node.point.x, node.point.y, selectionPolygon),
              )
            : svgDetection.textNodes;
          const nextPolygons: Polygon[] = normalized.map(
            (candidate, index) => ({
              id: index + 1,
              points: candidate.points,
              area: candidate.area,
              enabled: true,
            }),
          );
          const styleMap: Record<
            number,
            { fill: string | null; stroke: string | null }
          > = {};
          normalized.forEach((candidate, index) => {
            styleMap[index + 1] = {
              fill: candidate.fill,
              stroke: candidate.stroke,
            };
          });
          const autoTextPoints: TextPoint[] = [];
          textPool.forEach((textNode, index) => {
            const containingPolygons = nextPolygons.filter((polygon) =>
              pointInPolygon(
                textNode.point.x,
                textNode.point.y,
                polygon.points,
              ),
            );
            const nearBoundaryPolygons =
              containingPolygons.length <= 1
                ? nextPolygons.filter((polygon) => {
                    const tolerance = Math.max(
                      3,
                      Math.round(Math.sqrt(Math.max(1, polygon.area)) * 0.06),
                    );
                    const distanceSq = pointToPolygonEdgeDistanceSq(
                      textNode.point,
                      polygon.points,
                    );
                    return distanceSq <= tolerance * tolerance;
                  })
                : [];
            const candidatePolygons = [...containingPolygons];
            nearBoundaryPolygons.forEach((polygon) => {
              if (!candidatePolygons.some((item) => item.id === polygon.id)) {
                candidatePolygons.push(polygon);
              }
            });
            if (candidatePolygons.length === 0) {
              return;
            }
            const smallestPolygon = candidatePolygons.reduce(
              (smallest, current) =>
                current.area < smallest.area ? current : smallest,
            );
            const polygonCenter = getPolygonCenter(smallestPolygon);
            autoTextPoints.push({
              id: index + 1,
              point: polygonCenter,
              title: textNode.value,
              confidence: 100,
              polygonId: smallestPolygon.id,
              bbox: {
                x: clamp(Math.round(polygonCenter.x) - 1, 0, widthLimit - 1),
                y: clamp(Math.round(polygonCenter.y) - 1, 0, heightLimit - 1),
                width: 3,
                height: 3,
              },
              enabled: true,
            });
          });
          setPolygons(nextPolygons);
          setSvgPolygonStyles(styleMap);
          setTextPoints(autoTextPoints);
          setSelectedPolygonId(nextPolygons[0]?.id ?? null);
          setSelectedPolygonIds(nextPolygons[0] ? [nextPolygons[0].id] : []);
          setSelectedTextPointId(null);
          setDrawRectMode(false);
          setDrawRectStart(null);
          setDrawRectDraft(null);
          setStatus(
            `Detected ${nextPolygons.length} polygon(s) using native SVG parsing.${selectionPolygon ? " Applied selected-corner ROI." : ""}${svgDetection.warnings.length > 0 ? ` ${svgDetection.warnings.length} warning(s) for unsupported SVG elements.` : ""} Press T to detect text in selected polygon or R to draw a text region.`,
          );
        } catch (error) {
          const details =
            error instanceof Error && error.message
              ? ` (${error.message})`
              : "";
          console.error("SVG polygon detection failed:", error);
          setStatus(`SVG detection failed.${details}`);
        } finally {
          setIsDetecting(false);
        }
      });
      return;
    }

    if (!cvReady) {
      setStatus("OpenCV is still loading. Wait a moment and try again.");
      return;
    }
    if (!imageRef.current || !processCanvasRef.current) {
      setStatus("Upload an image first.");
      return;
    }
    if (
      imageSize.width <= 0 ||
      imageSize.height <= 0 ||
      imageRef.current.naturalWidth <= 0 ||
      imageRef.current.naturalHeight <= 0
    ) {
      setStatus("Image is still loading. Wait a moment, then detect again.");
      return;
    }
    setIsDetecting(true);
    setStatus("Running polygon detection...");
    window.requestAnimationFrame(async () => {
      try {
        const longestSide = Math.max(imageSize.width, imageSize.height);
        const detectionScale =
          longestSide > MAX_DETECTION_DIMENSION
            ? MAX_DETECTION_DIMENSION / longestSide
            : 1;
        const detectionSize = {
          width: Math.max(1, Math.round(imageSize.width * detectionScale)),
          height: Math.max(1, Math.round(imageSize.height * detectionScale)),
        };
        const scalePixelCorner = (point: Point | null) =>
          point
            ? {
                x: point.x * detectionScale,
                y: point.y * detectionScale,
              }
            : null;
        const detectionCorners: PixelCorners = {
          topLeft: scalePixelCorner(pixelCorners.topLeft),
          topRight: scalePixelCorner(pixelCorners.topRight),
          bottomRight: scalePixelCorner(pixelCorners.bottomRight),
          bottomLeft: scalePixelCorner(pixelCorners.bottomLeft),
        };
        const detectPolygonsFromImage =
          settings.detectionMode === "edge"
            ? detectPolygonsFromImageByEdge
            : detectPolygonsFromImageByColor;
        const result = detectPolygonsFromImage({
          canvas: processCanvasRef.current!,
          image: imageRef.current!,
          imageSize: detectionSize,
          settings,
          pixelCorners: detectionCorners,
        });
        const inverseScale = detectionScale > 0 ? 1 / detectionScale : 1;
        const scaledPolygons =
          detectionScale < 1
            ? result.polygons.map((polygon) => ({
                ...polygon,
                points: polygon.points.map((point) => ({
                  x: clamp(
                    Math.round(point.x * inverseScale),
                    0,
                    imageSize.width - 1,
                  ),
                  y: clamp(
                    Math.round(point.y * inverseScale),
                    0,
                    imageSize.height - 1,
                  ),
                })),
                area: polygon.area * inverseScale * inverseScale,
              }))
            : result.polygons;
        setPolygons(scaledPolygons);
        setSvgPolygonStyles({});
        setTextPoints([]);
        setSelectedPolygonId(scaledPolygons[0]?.id ?? null);
        setSelectedPolygonIds(scaledPolygons[0] ? [scaledPolygons[0].id] : []);
        setSelectedTextPointId(null);
        setDrawRectMode(false);
        setDrawRectStart(null);
        setDrawRectDraft(null);
        setStatus(
          `Detected ${scaledPolygons.length} polygon(s) using ${result.strategyLabel}.${detectionScale < 1 ? ` Processed at ${Math.round(detectionScale * 100)}% scale for performance.` : ""} Press T to detect text in selected polygon or R to draw a text region.`,
        );
      } catch (error) {
        let details = "";
        if (typeof error === "number") {
          try {
            const cvError = cv.exceptionFromPtr(error);
            details = cvError?.msg ? ` (${cvError.msg})` : "";
          } catch {
            details = "";
          }
        } else if (error instanceof Error && error.message) {
          details = ` (${error.message})`;
        }
        console.error("Polygon detection failed:", error);
        setStatus(
          `Detection failed. Try adjusting thresholds or using a cleaner image.${details}`,
        );
      } finally {
        setIsDetecting(false);
      }
    });
  };

  const geoTransform = useMemo(() => {
    if (!validGeoCorners) {
      return null;
    }
    const sourcePoints = CORNER_ORDER.map((corner) => pixelCorners[corner]);
    if (sourcePoints.some((point) => !point)) {
      return null;
    }

    const destinationPoints = CORNER_ORDER.map((corner) => ({
      x: validGeoCorners[corner].lon,
      y: validGeoCorners[corner].lat,
    }));

    const matrix: number[][] = [];
    const vector: number[] = [];

    for (let index = 0; index < sourcePoints.length; index += 1) {
      const source = sourcePoints[index]!;
      const destination = destinationPoints[index];
      matrix.push([
        source.x,
        source.y,
        1,
        0,
        0,
        0,
        -destination.x * source.x,
        -destination.x * source.y,
      ]);
      vector.push(destination.x);
      matrix.push([
        0,
        0,
        0,
        source.x,
        source.y,
        1,
        -destination.y * source.x,
        -destination.y * source.y,
      ]);
      vector.push(destination.y);
    }

    const solution = solveLinearSystem(matrix, vector);
    if (!solution) {
      return null;
    }

    return {
      h11: solution[0],
      h12: solution[1],
      h13: solution[2],
      h21: solution[3],
      h22: solution[4],
      h23: solution[5],
      h31: solution[6],
      h32: solution[7],
    };
  }, [pixelCorners, validGeoCorners]);

  const toGeoPoint = (point: Point) => {
    if (!geoTransform) {
      return null;
    }

    const denominator =
      geoTransform.h31 * point.x + geoTransform.h32 * point.y + 1;
    if (Math.abs(denominator) < 1e-10) {
      return null;
    }

    const lon =
      (geoTransform.h11 * point.x +
        geoTransform.h12 * point.y +
        geoTransform.h13) /
      denominator;
    const lat =
      (geoTransform.h21 * point.x +
        geoTransform.h22 * point.y +
        geoTransform.h23) /
      denominator;
    return { lon, lat };
  };

  const buildGeoJsonFromPolygons = ({
    includeTextPoints = true,
  }: { includeTextPoints?: boolean } = {}): GeoJsonFeatureCollection | null => {
    if (!canExport) {
      setStatus(
        "Need polygons + all four pixel corners + valid lat/lon values before export.",
      );
      return null;
    }
    if (!geoTransform) {
      setStatus(
        "Corner mapping is invalid (likely crossed corner order). Recheck TL/TR/BR/BL point assignments.",
      );
      return null;
    }
    const sourceImage = imageRef.current;
    let imageData: ImageData | null = null;
    if (sourceImage && imageSize.width > 0 && imageSize.height > 0) {
      const colorCanvas = document.createElement("canvas");
      colorCanvas.width = imageSize.width;
      colorCanvas.height = imageSize.height;
      const colorContext = colorCanvas.getContext("2d");
      if (colorContext) {
        colorContext.drawImage(
          sourceImage,
          0,
          0,
          imageSize.width,
          imageSize.height,
        );
        imageData = colorContext.getImageData(
          0,
          0,
          imageSize.width,
          imageSize.height,
        );
      }
    }

    const polygonFeatures = polygons
      .filter((polygon) => polygon.enabled)
      .map((polygon) => {
        let fillHex = "#999999";
        let fillOpacity = 0.8;
        let fillRgb: [number, number, number] = [153, 153, 153];
        const svgStyle = svgPolygonStyles[polygon.id];
        const svgFill = svgStyle?.fill?.trim() ?? null;
        const useSvgFill =
          sourceKind === "svg" &&
          svgFill !== null &&
          svgFill !== "" &&
          svgFill.toLowerCase() !== "none";

        if (useSvgFill) {
          fillHex = svgFill!;
          fillOpacity = 1;
        } else if (imageData && polygon.points.length >= 3) {
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          for (const point of polygon.points) {
            minX = Math.min(minX, point.x);
            minY = Math.min(minY, point.y);
            maxX = Math.max(maxX, point.x);
            maxY = Math.max(maxY, point.y);
          }
          const xStart = Math.max(0, Math.floor(minX));
          const yStart = Math.max(0, Math.floor(minY));
          const xEnd = Math.min(imageSize.width - 1, Math.ceil(maxX));
          const yEnd = Math.min(imageSize.height - 1, Math.ceil(maxY));

          const area = Math.max(1, (xEnd - xStart + 1) * (yEnd - yStart + 1));
          const sampleStep = Math.max(1, Math.floor(Math.sqrt(area / 20000)));
          let rSum = 0;
          let gSum = 0;
          let bSum = 0;
          let aSum = 0;
          let count = 0;

          for (let y = yStart; y <= yEnd; y += sampleStep) {
            for (let x = xStart; x <= xEnd; x += sampleStep) {
              if (!pointInPolygon(x + 0.5, y + 0.5, polygon.points)) {
                continue;
              }
              const offset = (y * imageData.width + x) * 4;
              const alpha = imageData.data[offset + 3];
              if (alpha < 8) {
                continue;
              }
              rSum += imageData.data[offset];
              gSum += imageData.data[offset + 1];
              bSum += imageData.data[offset + 2];
              aSum += alpha;
              count += 1;
            }
          }

          if (count > 0) {
            const r = rSum / count;
            const g = gSum / count;
            const b = bSum / count;
            const a = aSum / count;
            fillRgb = [Math.round(r), Math.round(g), Math.round(b)];
            fillHex = rgbToHex(r, g, b);
            fillOpacity = Math.max(0.1, Math.min(1, a / 255));
          }
        }

        const coordinates = polygon.points
          .map((point) => toGeoPoint(point))
          .filter(
            (point): point is { lat: number; lon: number } => point !== null,
          )
          .map((point) => [point.lon, point.lat]);
        if (coordinates.length >= 3) {
          coordinates.push([...coordinates[0]]);
        }
        return {
          type: "Feature" as const,
          id: polygon.id,
          properties: {
            id: polygon.id,
            area_px: polygon.area,
            fill: fillHex,
            "fill-opacity": fillOpacity,
            fill_rgb: fillRgb,
          },
          geometry: { type: "Polygon" as const, coordinates: [coordinates] },
        };
      })
      .filter((feature) => feature.geometry.coordinates[0].length >= 4);

    const textPointFeatures: GeoJsonFeatureCollection["features"] =
      includeTextPoints && textPoints.length > 0
        ? textPoints
            .filter((textPoint) => textPoint.enabled)
            .map((textPoint) => {
              const geoPoint = toGeoPoint(textPoint.point);
              if (!geoPoint) {
                return null;
              }
              return {
                type: "Feature" as const,
                id: `text-${textPoint.id}`,
                properties: {
                  id: `text-${textPoint.id}`,
                  title: textPoint.title,
                  confidence: textPoint.confidence,
                  polygon_id: textPoint.polygonId,
                  bbox_px: textPoint.bbox,
                },
                geometry: {
                  type: "Point" as const,
                  coordinates: [geoPoint.lon, geoPoint.lat],
                },
              };
            })
            .filter(
              (feature): feature is NonNullable<typeof feature> =>
                feature !== null,
            )
        : [];

    return {
      type: "FeatureCollection",
      features: [...polygonFeatures, ...textPointFeatures],
    };
  };

  const downloadGeoJson = (geoJson: GeoJsonFeatureCollection) => {
    const blob = new Blob([JSON.stringify(geoJson, null, 2)], {
      type: "application/geo+json",
    });
    const downloadUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = downloadUrl;
    anchor.download = `${imageName || "floorplan"}-polygons.geojson`;
    anchor.click();
    URL.revokeObjectURL(downloadUrl);
  };

  const exportGeoJson = () => {
    const geojson = buildGeoJsonFromPolygons({ includeTextPoints: true });
    if (!geojson) {
      return;
    }
    downloadGeoJson(geojson);
    setStatus(`Exported ${geojson.features.length} feature(s) as GeoJSON.`);
  };

  const openMapEditor = () => {
    const geojson = buildGeoJsonFromPolygons({ includeTextPoints: true });
    if (!geojson) {
      return;
    }
    setEditorGeoJson(geojson);
    setStatus(`Opened map editor with ${geojson.features.length} feature(s).`);
  };

  const updateGeoCorner = (
    corner: CornerKey,
    field: "lat" | "lon",
    value: string,
  ) => {
    setGeoCorners((previous) => ({
      ...previous,
      [corner]: { ...previous[corner], [field]: value },
    }));
  };

  const updateSetting = <K extends keyof DetectionSettings>(
    key: K,
    value: DetectionSettings[K],
  ) => {
    setSettings((previous) => ({ ...previous, [key]: value }));
  };

  const applyEdgeMapPreset = () => {
    setSettings((previous) => ({
      ...previous,
      detectionMode: "edge",
      polygonShapeMode: "detected",
      floodFillPreprocessEnabled: true,
      cannyLow: 35,
      cannyHigh: 110,
      minArea: Math.max(180, Math.round(previous.minArea * 0.45)),
      minExtent: Math.min(previous.minExtent, 0.14),
      textDentConcavityMax: Math.max(previous.textDentConcavityMax, 0.24),
      textNotchCloseIterations: Math.max(previous.textNotchCloseIterations, 2),
      textHoleFillMinArea: Math.max(previous.textHoleFillMinArea, 120),
      textHoleFillAreaMultiplier: Math.max(
        previous.textHoleFillAreaMultiplier,
        3,
      ),
    }));
    setStatus(
      "Applied edge-map preset. Run Detect polygons and adjust Canny/min area if needed.",
    );
  };

  const togglePolygon = (polygonId: number) => {
    setPolygons((previous) =>
      previous.map((polygon) =>
        polygon.id === polygonId
          ? { ...polygon, enabled: !polygon.enabled }
          : polygon,
      ),
    );
  };

  const handlePolygonSelection = (polygonId: number, additive: boolean) => {
    if (!additive) {
      setSelectedPolygonId(polygonId);
      setSelectedPolygonIds([polygonId]);
      setSelectedTextPointId(null);
      return;
    }
    setSelectedTextPointId(null);
    setSelectedPolygonIds((previous) => {
      const exists = previous.includes(polygonId);
      if (exists) {
        const next = previous.filter((id) => id !== polygonId);
        setSelectedPolygonId(next[0] ?? null);
        return next;
      }
      const next = [...previous, polygonId];
      setSelectedPolygonId(polygonId);
      return next;
    });
  };

  const mergeSelectedPolygons = () => {
    if (selectedPolygonIds.length < 2) {
      setStatus("Select at least two polygons to merge.");
      return;
    }
    const selectedSet = new Set(selectedPolygonIds);
    const selected = polygons.filter((polygon) => selectedSet.has(polygon.id));
    if (selected.length < 2) {
      setStatus("Selected polygons are no longer available.");
      return;
    }

    const mergedPoints = computeConvexHull(
      selected.flatMap((polygon) => polygon.points),
    );
    if (mergedPoints.length < 3) {
      setStatus("Could not merge polygons into a valid shape.");
      return;
    }

    const mergedArea = computePolygonArea(mergedPoints);
    if (mergedArea <= 1) {
      setStatus("Merged polygon area is too small.");
      return;
    }

    const mergedId = Math.max(0, ...polygons.map((polygon) => polygon.id)) + 1;
    const remaining = polygons.filter(
      (polygon) => !selectedSet.has(polygon.id),
    );
    const mergedPolygon: Polygon = {
      id: mergedId,
      points: mergedPoints,
      area: mergedArea,
      enabled: true,
    };
    setPolygons([...remaining, mergedPolygon]);
    setSvgPolygonStyles((previous) => {
      const next: Record<
        number,
        { fill: string | null; stroke: string | null }
      > = {};
      Object.entries(previous).forEach(([key, value]) => {
        const id = Number(key);
        if (!selectedSet.has(id)) {
          next[id] = value;
        }
      });
      next[mergedId] = { fill: null, stroke: null };
      return next;
    });
    setTextPoints((previous) =>
      previous.map((textPoint) =>
        textPoint.polygonId !== null && selectedSet.has(textPoint.polygonId)
          ? { ...textPoint, polygonId: mergedId }
          : textPoint,
      ),
    );
    setSelectedPolygonId(mergedId);
    setSelectedPolygonIds([mergedId]);
    setSelectedTextPointId(null);
    setStatus(`Merged ${selected.length} polygons into polygon #${mergedId}.`);
  };

  const openGeoReferenceFloorPlan = () => {
    setIsGeoReferenceFloorPlanOpen(true);
    setStatus("Geo-reference floorplan.");
  };

  const handleCornersPicked = (picked: {
    geoCorners: {
      topLeft: { lat: number; lon: number };
      topRight: { lat: number; lon: number };
      bottomRight: { lat: number; lon: number };
      bottomLeft: { lat: number; lon: number };
    };
    pixelCorners: {
      topLeft: Point;
      topRight: Point;
      bottomRight: Point;
      bottomLeft: Point;
    };
  }) => {
    setGeoCorners({
      topLeft: {
        lat: String(picked.geoCorners.topLeft.lat),
        lon: String(picked.geoCorners.topLeft.lon),
      },
      topRight: {
        lat: String(picked.geoCorners.topRight.lat),
        lon: String(picked.geoCorners.topRight.lon),
      },
      bottomRight: {
        lat: String(picked.geoCorners.bottomRight.lat),
        lon: String(picked.geoCorners.bottomRight.lon),
      },
      bottomLeft: {
        lat: String(picked.geoCorners.bottomLeft.lat),
        lon: String(picked.geoCorners.bottomLeft.lon),
      },
    });
    setPixelCorners({
      topLeft: picked.pixelCorners.topLeft,
      topRight: picked.pixelCorners.topRight,
      bottomRight: picked.pixelCorners.bottomRight,
      bottomLeft: picked.pixelCorners.bottomLeft,
    });
    setStatus("Geo-reference and pixel corners applied from map.");
  };

  return (
    <main className="app">
      <SettingsPanel
        imageLoaded={Boolean(imageUrl)}
        rotationDegrees={rotationDegrees}
        rotationInput={rotationInput}
        activeCornerPick={activeCornerPick}
        geoCorners={geoCorners}
        settings={settings}
        isDetecting={isDetecting}
        canExport={canExport}
        canOpenEditor={canExport}
        cvReady={cvReady || sourceKind === "svg"}
        status={status}
        onImageUpload={handleImageUpload}
        onRotationInputChange={handleRotationInputChange}
        onApplyRotation={() => {
          void rotateImage(rotationInput);
        }}
        onCornerPick={setActiveCornerPick}
        onGeoChange={updateGeoCorner}
        onSettingsChange={updateSetting}
        onDetect={detectPolygons}
        onApplyEdgePreset={applyEdgeMapPreset}
        onExport={exportGeoJson}
        onOpenEditor={openMapEditor}
        onGeoReferenceFloorPlan={openGeoReferenceFloorPlan}
      />
      <section className="workspace">
        <MapStage
          imageUrl={imageUrl}
          imageSize={imageSize}
          displaySize={displaySize}
          zoom={stageZoom}
          activeCornerPick={activeCornerPick}
          pixelCorners={pixelCorners}
          polygons={polygons}
          textPoints={textPoints}
          selectedPolygonId={selectedPolygonId}
          selectedPolygonIds={selectedPolygonIds}
          selectedTextPointId={selectedTextPointId}
          stageRef={stageRef}
          imageRef={imageRef}
          processCanvasRef={processCanvasRef}
          onImageLoaded={handleImageLoaded}
          onOverlayClick={handleOverlayClick}
          onOverlayMouseDown={handleOverlayMouseDown}
          onOverlayMouseMove={handleOverlayMouseMove}
          onOverlayMouseUp={handleOverlayMouseUp}
          onSelectPolygon={handlePolygonSelection}
          onSelectTextPoint={(textPointId) => {
            setSelectedTextPointId(textPointId);
            setSelectedPolygonId(null);
            setSelectedPolygonIds([]);
          }}
          onSetDragState={setDragState}
          onZoomChange={handleStageZoomChange}
          convertPolygonToSvgPoints={convertPolygonToSvgPoints}
          drawRectMode={drawRectMode}
          drawRectDraft={drawRectDraft}
        />
        <PolygonList
          polygons={polygons}
          selectedPolygonId={selectedPolygonId}
          selectedPolygonIds={selectedPolygonIds}
          onToggle={togglePolygon}
          onSelect={handlePolygonSelection}
          onMergeSelected={mergeSelectedPolygons}
        />
      </section>
      {editorGeoJson ? (
        <div className="editor-overlay">
          <div className="editor-modal">
            <GeoJsonMapEditor
              geoJson={editorGeoJson}
              onChange={setEditorGeoJson}
              onClose={() => setEditorGeoJson(null)}
            />
          </div>
        </div>
      ) : null}
      {isGeoReferenceFloorPlanOpen ? (
        <div className="editor-overlay">
          <div className="editor-modal">
            <GeoReferenceFloorPlan
              key={imageUrl ?? "no-image"}
              imageUrl={imageUrl}
              referenceImageSize={
                imageSize.width > 0 && imageSize.height > 0 ? imageSize : null
              }
              onClose={() => setIsGeoReferenceFloorPlanOpen(false)}
              onCornersPicked={handleCornersPicked}
            />
          </div>
        </div>
      ) : null}
    </main>
  );
}
