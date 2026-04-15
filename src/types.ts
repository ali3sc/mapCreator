export type Point = {
  x: number;
  y: number;
};

export type Polygon = {
  id: number;
  points: Point[];
  area: number;
  enabled: boolean;
};

export type TextPoint = {
  id: number;
  point: Point;
  title: string;
  confidence: number;
  polygonId: number | null;
  bbox: { x: number; y: number; width: number; height: number };
  enabled: boolean;
};

export type GeoCorner = {
  lat: string;
  lon: string;
};

export type DragState = {
  polygonId: number;
  pointIndex: number;
} | null;

export type CornerKey = "topLeft" | "topRight" | "bottomRight" | "bottomLeft";
export type DetectionMode = "color" | "edge";
export type PolygonShapeMode = "boundingBox" | "detected";
export type SourceKind = "bitmap" | "svg";

export type PixelCorners = Record<CornerKey, Point | null>;
export type GeoCorners = Record<CornerKey, GeoCorner>;

export type DetectionSettings = {
  detectionMode: DetectionMode;
  polygonShapeMode: PolygonShapeMode;
  floodFillPreprocessEnabled: boolean;
  minArea: number;
  cannyLow: number;
  cannyHigh: number;
  minSaturation: number;
  minBackgroundDiff: number;
  minExtent: number;
  maxComplexity: number;
  textDentConcavityMax: number;
  textNotchCloseIterations: number;
  textHoleFillMinArea: number;
  textHoleFillAreaMultiplier: number;
};

export type SvgGeometrySource = "rect" | "polygon" | "path";

export type SvgPolygonCandidate = {
  id: string;
  source: SvgGeometrySource;
  points: Point[];
  fill: string | null;
  stroke: string | null;
};

export type SvgTextCandidate = {
  id: string;
  value: string;
  point: Point;
};

export type SvgDetectionResult = {
  width: number;
  height: number;
  polygons: SvgPolygonCandidate[];
  textNodes: SvgTextCandidate[];
  warnings: string[];
};

export type NumericGeoCorners = {
  topLeft: { lat: number; lon: number };
  topRight: { lat: number; lon: number };
  bottomRight: { lat: number; lon: number };
  bottomLeft: { lat: number; lon: number };
};

export type GeoJsonPolygonGeometry = {
  type: "Polygon";
  coordinates: number[][][];
};

export type GeoJsonPointGeometry = {
  type: "Point";
  coordinates: number[];
};

export type GeoJsonFeature = {
  type: "Feature";
  id?: string | number;
  properties: Record<string, unknown>;
  geometry: GeoJsonPolygonGeometry | GeoJsonPointGeometry;
};

export type GeoJsonFeatureCollection = {
  type: "FeatureCollection";
  features: GeoJsonFeature[];
};
