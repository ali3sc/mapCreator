import cv from "@techstark/opencv-js";
import type {
  DetectionSettings,
  PixelCorners,
  Point,
  Polygon,
  TextPoint,
} from "./types";

type DetectParams = {
  canvas: HTMLCanvasElement;
  image: HTMLImageElement;
  imageSize: { width: number; height: number };
  settings: DetectionSettings;
  pixelCorners: PixelCorners;
};

type DetectResult = {
  polygons: Polygon[];
  strategyLabel: "color regions" | "edge regions";
};

export const detectPolygonsFromImageByColor = ({
  canvas,
  image,
  imageSize,
  settings,
  pixelCorners,
}: DetectParams): DetectResult => {
  const clamp = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, min), max);

  const contourTouchesBorder = (
    contour: cv.Mat,
    width: number,
    height: number,
  ) => {
    const data = contour.data32S;
    for (let index = 0; index < data.length; index += 2) {
      const x = data[index];
      const y = data[index + 1];
      if (x <= 0 || y <= 0 || x >= width - 1 || y >= height - 1) {
        return true;
      }
    }
    return false;
  };

  const fillSmallInteriorHoles = (mask: cv.Mat, maxHoleArea: number) => {
    if (maxHoleArea <= 0) {
      return;
    }

    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    try {
      cv.findContours(
        mask,
        contours,
        hierarchy,
        cv.RETR_CCOMP,
        cv.CHAIN_APPROX_SIMPLE,
      );

      const hierarchyData = hierarchy.data32S;
      for (let index = 0; index < contours.size(); index += 1) {
        const parentIndex = hierarchyData[index * 4 + 3];
        if (parentIndex < 0) {
          continue;
        }

        const contour = contours.get(index);
        const area = Math.abs(cv.contourArea(contour));
        if (area <= maxHoleArea) {
          cv.drawContours(mask, contours, index, new cv.Scalar(255), cv.FILLED);
        }
        contour.delete();
      }
    } finally {
      contours.delete();
      hierarchy.delete();
    }
  };

  const applySelectionMask = (mask: cv.Mat, source: cv.Mat) => {
    if (
      !pixelCorners.topLeft ||
      !pixelCorners.topRight ||
      !pixelCorners.bottomRight ||
      !pixelCorners.bottomLeft
    ) {
      return;
    }

    const selectionMask = cv.Mat.zeros(source.rows, source.cols, cv.CV_8UC1);
    const corners = [
      pixelCorners.topLeft,
      pixelCorners.topRight,
      pixelCorners.bottomRight,
      pixelCorners.bottomLeft,
    ];
    const contourData = new Int32Array(
      corners.flatMap((point) => [
        clamp(Math.round(point.x), 0, source.cols - 1),
        clamp(Math.round(point.y), 0, source.rows - 1),
      ]),
    );
    const roiContour = cv.matFromArray(4, 1, cv.CV_32SC2, contourData);
    const roiContours = new cv.MatVector();

    try {
      roiContours.push_back(roiContour);
      cv.fillPoly(selectionMask, roiContours, new cv.Scalar(255));
      cv.bitwise_and(mask, selectionMask, mask);
    } finally {
      roiContour.delete();
      roiContours.delete();
      selectionMask.delete();
    }
  };

  const rectToPolygonPoints = (rect: cv.Rect): Point[] => {
    const x1 = rect.x;
    const y1 = rect.y;
    const x2 = rect.x + rect.width;
    const y2 = rect.y + rect.height;
    return [
      { x: x1, y: y1 },
      { x: x2, y: y1 },
      { x: x2, y: y2 },
      { x: x1, y: y2 },
    ];
  };

  const isLikelyTextRegion = (
    contourArea: number,
    rect: cv.Rect,
    settingsThresholds: DetectionSettings,
  ) => {
    const rectArea = rect.width * rect.height;
    if (rectArea <= 0) {
      return true;
    }

    const fillRatio = contourArea / rectArea;
    const minSide = Math.min(rect.width, rect.height);
    const maxSide = Math.max(rect.width, rect.height);
    const aspect = maxSide / Math.max(1, minSide);

    if (fillRatio < Math.max(0.16, settingsThresholds.minExtent * 0.5)) {
      return true;
    }
    if (minSide < 8 && contourArea < settingsThresholds.minArea * 3) {
      return true;
    }
    if (aspect > 15 && contourArea < settingsThresholds.minArea * 5) {
      return true;
    }
    return false;
  };

  const extractBoundingBoxPolygons = (
    mask: cv.Mat,
    source: cv.Mat,
  ): Polygon[] => {
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    const polygons: Polygon[] = [];

    try {
      cv.findContours(
        mask,
        contours,
        hierarchy,
        cv.RETR_EXTERNAL,
        cv.CHAIN_APPROX_SIMPLE,
      );

      const maxAllowedArea = source.rows * source.cols * 0.9;
      for (let index = 0; index < contours.size(); index += 1) {
        const contour = contours.get(index);
        const contourArea = Math.abs(cv.contourArea(contour));
        const rect = cv.boundingRect(contour);
        const rectArea = rect.width * rect.height;

        if (
          contourArea < settings.minArea ||
          contourArea > maxAllowedArea ||
          rect.width < 2 ||
          rect.height < 2 ||
          contourTouchesBorder(contour, source.cols, source.rows)
        ) {
          contour.delete();
          continue;
        }

        const extent = rectArea > 0 ? contourArea / rectArea : 0;
        if (extent < Math.max(0.12, settings.minExtent * 0.45)) {
          contour.delete();
          continue;
        }

        if (isLikelyTextRegion(contourArea, rect, settings)) {
          contour.delete();
          continue;
        }

        polygons.push({
          id: polygons.length + 1,
          points: rectToPolygonPoints(rect),
          area: rectArea,
          enabled: true,
        });

        contour.delete();
      }
    } finally {
      contours.delete();
      hierarchy.delete();
    }

    polygons.sort((left, right) => right.area - left.area);
    return polygons.map((polygon, index) => ({ ...polygon, id: index + 1 }));
  };

  canvas.width = imageSize.width;
  canvas.height = imageSize.height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Could not initialize canvas context.");
  }
  context.drawImage(image, 0, 0, imageSize.width, imageSize.height);

  let source: cv.Mat | null = null;
  let gray: cv.Mat | null = null;
  let blurred: cv.Mat | null = null;
  let edges: cv.Mat | null = null;
  let closedEdges: cv.Mat | null = null;
  let rgb: cv.Mat | null = null;
  let hsv: cv.Mat | null = null;
  let hsvChannels: cv.MatVector | null = null;
  let saturationMask: cv.Mat | null = null;
  let borderMask: cv.Mat | null = null;
  let backgroundColorMat: cv.Mat | null = null;
  let diffRgb: cv.Mat | null = null;
  let diffGray: cv.Mat | null = null;
  let backgroundDiffMask: cv.Mat | null = null;
  let colorMask: cv.Mat | null = null;
  let edgeBarrier: cv.Mat | null = null;
  let separatedMask: cv.Mat | null = null;
  let smallKernel: cv.Mat | null = null;

  try {
    source = cv.imread(canvas);
    gray = new cv.Mat();
    blurred = new cv.Mat();
    edges = new cv.Mat();
    closedEdges = new cv.Mat();
    rgb = new cv.Mat();
    hsv = new cv.Mat();
    hsvChannels = new cv.MatVector();
    saturationMask = new cv.Mat();
    borderMask = new cv.Mat();
    backgroundColorMat = new cv.Mat();
    diffRgb = new cv.Mat();
    diffGray = new cv.Mat();
    backgroundDiffMask = new cv.Mat();
    colorMask = new cv.Mat();
    edgeBarrier = new cv.Mat();
    separatedMask = new cv.Mat();
    smallKernel = cv.Mat.ones(3, 3, cv.CV_8U);

    cv.cvtColor(source, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    cv.Canny(blurred, edges, settings.cannyLow, settings.cannyHigh);
    cv.morphologyEx(
      edges,
      closedEdges,
      cv.MORPH_CLOSE,
      smallKernel,
      new cv.Point(-1, -1),
      2,
    );

    cv.cvtColor(source, rgb, cv.COLOR_RGBA2RGB);
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
    cv.split(hsv, hsvChannels);
    const saturationChannel = hsvChannels.get(1);
    cv.threshold(
      saturationChannel,
      saturationMask,
      settings.minSaturation,
      255,
      cv.THRESH_BINARY,
    );
    saturationChannel.delete();

    const borderInset = Math.max(
      4,
      Math.floor(Math.min(source.rows, source.cols) * 0.05),
    );
    borderMask = cv.Mat.zeros(source.rows, source.cols, cv.CV_8UC1);
    cv.rectangle(
      borderMask,
      new cv.Point(0, 0),
      new cv.Point(source.cols - 1, source.rows - 1),
      new cv.Scalar(255),
      cv.FILLED,
    );
    cv.rectangle(
      borderMask,
      new cv.Point(borderInset, borderInset),
      new cv.Point(
        source.cols - 1 - borderInset,
        source.rows - 1 - borderInset,
      ),
      new cv.Scalar(0),
      cv.FILLED,
    );

    const borderMean = cv.mean(rgb, borderMask);
    backgroundColorMat = new cv.Mat(
      source.rows,
      source.cols,
      cv.CV_8UC3,
      new cv.Scalar(borderMean[0], borderMean[1], borderMean[2], 0),
    );
    cv.absdiff(rgb, backgroundColorMat, diffRgb);
    cv.cvtColor(diffRgb, diffGray, cv.COLOR_RGB2GRAY);
    cv.threshold(
      diffGray,
      backgroundDiffMask,
      settings.minBackgroundDiff,
      255,
      cv.THRESH_BINARY,
    );

    cv.bitwise_or(saturationMask, backgroundDiffMask, colorMask);
    cv.morphologyEx(
      colorMask,
      colorMask,
      cv.MORPH_CLOSE,
      smallKernel,
      new cv.Point(-1, -1),
      2,
    );
    cv.morphologyEx(
      colorMask,
      colorMask,
      cv.MORPH_OPEN,
      smallKernel,
      new cv.Point(-1, -1),
      1,
    );

    cv.dilate(closedEdges, edgeBarrier, smallKernel, new cv.Point(-1, -1), 1);
    cv.bitwise_not(edgeBarrier, edgeBarrier);
    cv.bitwise_and(colorMask, edgeBarrier, separatedMask);

    const healKernel = cv.Mat.ones(5, 5, cv.CV_8U);
    cv.morphologyEx(
      separatedMask,
      separatedMask,
      cv.MORPH_CLOSE,
      healKernel,
      new cv.Point(-1, -1),
      settings.textNotchCloseIterations,
    );
    healKernel.delete();

    const maxHoleArea = Math.max(
      settings.textHoleFillMinArea,
      settings.minArea * settings.textHoleFillAreaMultiplier,
    );
    fillSmallInteriorHoles(separatedMask, maxHoleArea);
    applySelectionMask(separatedMask, source);

    return {
      polygons: extractBoundingBoxPolygons(separatedMask, source),
      strategyLabel: "color regions",
    };
  } finally {
    source?.delete();
    gray?.delete();
    blurred?.delete();
    edges?.delete();
    closedEdges?.delete();
    rgb?.delete();
    hsv?.delete();
    hsvChannels?.delete();
    saturationMask?.delete();
    borderMask?.delete();
    backgroundColorMat?.delete();
    diffRgb?.delete();
    diffGray?.delete();
    backgroundDiffMask?.delete();
    colorMask?.delete();
    edgeBarrier?.delete();
    separatedMask?.delete();
    smallKernel?.delete();
  }
};

export const detectPolygonsFromImageByEdge = ({
  canvas,
  image,
  imageSize,
  settings,
  pixelCorners,
}: DetectParams): DetectResult => {
  const clamp = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, min), max);

  const contourTouchesBorder = (
    contour: cv.Mat,
    width: number,
    height: number,
  ) => {
    const data = contour.data32S;
    for (let index = 0; index < data.length; index += 2) {
      const x = data[index];
      const y = data[index + 1];
      if (x <= 0 || y <= 0 || x >= width - 1 || y >= height - 1) {
        return true;
      }
    }
    return false;
  };

  const applySelectionMask = (mask: cv.Mat, source: cv.Mat) => {
    if (
      !pixelCorners.topLeft ||
      !pixelCorners.topRight ||
      !pixelCorners.bottomRight ||
      !pixelCorners.bottomLeft
    ) {
      return;
    }

    const selectionMask = cv.Mat.zeros(source.rows, source.cols, cv.CV_8UC1);
    const corners = [
      pixelCorners.topLeft,
      pixelCorners.topRight,
      pixelCorners.bottomRight,
      pixelCorners.bottomLeft,
    ];
    const contourData = new Int32Array(
      corners.flatMap((point) => [
        clamp(Math.round(point.x), 0, source.cols - 1),
        clamp(Math.round(point.y), 0, source.rows - 1),
      ]),
    );
    const roiContour = cv.matFromArray(4, 1, cv.CV_32SC2, contourData);
    const roiContours = new cv.MatVector();

    try {
      roiContours.push_back(roiContour);
      cv.fillPoly(selectionMask, roiContours, new cv.Scalar(255));
      cv.bitwise_and(mask, selectionMask, mask);
    } finally {
      roiContour.delete();
      roiContours.delete();
      selectionMask.delete();
    }
  };

  const extractBoundingBoxPolygons = (
    mask: cv.Mat,
    source: cv.Mat,
  ): Polygon[] => {
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    const polygons: Polygon[] = [];

    try {
      cv.findContours(
        mask,
        contours,
        hierarchy,
        cv.RETR_EXTERNAL,
        cv.CHAIN_APPROX_SIMPLE,
      );

      const maxAllowedArea = source.rows * source.cols * 0.9;
      for (let index = 0; index < contours.size(); index += 1) {
        const contour = contours.get(index);
        const contourArea = Math.abs(cv.contourArea(contour));
        const rect = cv.boundingRect(contour);
        const rectArea = rect.width * rect.height;

        if (
          contourArea < settings.minArea ||
          contourArea > maxAllowedArea ||
          contourTouchesBorder(contour, source.cols, source.rows)
        ) {
          contour.delete();
          continue;
        }

        polygons.push({
          id: polygons.length + 1,
          points: [
            { x: rect.x, y: rect.y },
            { x: rect.x + rect.width, y: rect.y },
            { x: rect.x + rect.width, y: rect.y + rect.height },
            { x: rect.x, y: rect.y + rect.height },
          ],
          area: rectArea,
          enabled: true,
        });
        contour.delete();
      }
    } finally {
      contours.delete();
      hierarchy.delete();
    }

    polygons.sort((left, right) => right.area - left.area);
    return polygons.map((polygon, index) => ({ ...polygon, id: index + 1 }));
  };

  canvas.width = imageSize.width;
  canvas.height = imageSize.height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Could not initialize canvas context.");
  }
  context.drawImage(image, 0, 0, imageSize.width, imageSize.height);

  let source: cv.Mat | null = null;
  let gray: cv.Mat | null = null;
  let blurred: cv.Mat | null = null;
  let edges: cv.Mat | null = null;
  let closedEdges: cv.Mat | null = null;
  let regionMask: cv.Mat | null = null;
  let denoisedMask: cv.Mat | null = null;
  let kernel: cv.Mat | null = null;

  try {
    source = cv.imread(canvas);
    gray = new cv.Mat();
    blurred = new cv.Mat();
    edges = new cv.Mat();
    closedEdges = new cv.Mat();
    regionMask = new cv.Mat();
    denoisedMask = new cv.Mat();
    kernel = cv.Mat.ones(3, 3, cv.CV_8U);

    cv.cvtColor(source, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    cv.Canny(blurred, edges, settings.cannyLow, settings.cannyHigh);
    cv.morphologyEx(
      edges,
      closedEdges,
      cv.MORPH_CLOSE,
      kernel,
      new cv.Point(-1, -1),
      2,
    );
    cv.bitwise_not(closedEdges, regionMask);
    cv.morphologyEx(
      regionMask,
      denoisedMask,
      cv.MORPH_OPEN,
      kernel,
      new cv.Point(-1, -1),
      1,
    );
    applySelectionMask(denoisedMask, source);

    return {
      polygons: extractBoundingBoxPolygons(denoisedMask, source),
      strategyLabel: "edge regions",
    };
  } finally {
    source?.delete();
    gray?.delete();
    blurred?.delete();
    edges?.delete();
    closedEdges?.delete();
    regionMask?.delete();
    denoisedMask?.delete();
    kernel?.delete();
  }
};

let ocrWorkerPromise: Promise<{
  setParameters: (params: Record<string, unknown>) => Promise<unknown>;
  recognize: (
    image: HTMLCanvasElement,
  ) => Promise<{ data?: { text?: string; confidence?: number } }>;
}> | null = null;

const getOcrWorker = async () => {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const tesseractModule = (await import("tesseract.js")) as {
        createWorker?: (
          langs?: string,
          oem?: number,
          options?: Record<string, unknown>,
        ) => Promise<{
          setParameters: (params: Record<string, unknown>) => Promise<unknown>;
          recognize: (
            image: HTMLCanvasElement,
          ) => Promise<{ data?: { text?: string; confidence?: number } }>;
        }>;
        default?: {
          createWorker?: (
            langs?: string,
            oem?: number,
            options?: Record<string, unknown>,
          ) => Promise<{
            setParameters: (
              params: Record<string, unknown>,
            ) => Promise<unknown>;
            recognize: (
              image: HTMLCanvasElement,
            ) => Promise<{ data?: { text?: string; confidence?: number } }>;
          }>;
        };
      };

      const createWorkerFn =
        tesseractModule.createWorker ?? tesseractModule.default?.createWorker;
      if (!createWorkerFn) {
        throw new Error("Could not load tesseract.js createWorker.");
      }

      const worker = await createWorkerFn("eng", 1, { logger: () => {} });
      await worker.setParameters({
        tessedit_pageseg_mode: "6",
        preserve_interword_spaces: "1",
      });
      return worker;
    })();
  }
  return ocrWorkerPromise;
};

const cleanRecognizedText = (rawText: string) =>
  rawText
    .replace(/\s+/g, " ")
    .replace(/[|]+/g, "")
    .replace(/[^\w\-./&()+ ]/g, "")
    .trim();

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

type OcrCandidate = {
  canvas: HTMLCanvasElement;
  psm: "6" | "7" | "8";
  focus: "center" | "full";
};

const createCanvas = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
};

const makeScaledCanvas = (source: HTMLCanvasElement, scale: number) => {
  const nextCanvas = createCanvas(source.width * scale, source.height * scale);
  const context = nextCanvas.getContext("2d");
  if (!context) {
    return null;
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, nextCanvas.width, nextCanvas.height);
  return nextCanvas;
};

const makeInsetCanvas = (source: HTMLCanvasElement, insetPx: number) => {
  const maxInset = Math.floor(Math.min(source.width, source.height) / 3);
  const inset = Math.max(0, Math.min(Math.round(insetPx), maxInset));
  if (inset <= 0) {
    return source;
  }
  const width = Math.max(1, source.width - inset * 2);
  const height = Math.max(1, source.height - inset * 2);
  const nextCanvas = createCanvas(width, height);
  const context = nextCanvas.getContext("2d");
  if (!context) {
    return source;
  }
  context.drawImage(
    source,
    inset,
    inset,
    width,
    height,
    0,
    0,
    width,
    height,
  );
  return nextCanvas;
};

const makeBinarizedCanvas = (
  source: HTMLCanvasElement,
  {
    threshold,
    trimBorderPx,
  }: {
    threshold: number;
    trimBorderPx: number;
  },
) => {
  const nextCanvas = createCanvas(source.width, source.height);
  const context = nextCanvas.getContext("2d");
  if (!context) {
    return null;
  }
  context.drawImage(source, 0, 0);
  const imageData = context.getImageData(0, 0, nextCanvas.width, nextCanvas.height);
  const data = imageData.data;
  for (let index = 0; index < data.length; index += 4) {
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];
    const luminance = r * 0.299 + g * 0.587 + b * 0.114;
    const value = luminance >= threshold ? 255 : 0;
    data[index] = value;
    data[index + 1] = value;
    data[index + 2] = value;
    data[index + 3] = 255;
  }
  context.putImageData(imageData, 0, 0);

  if (trimBorderPx > 0) {
    context.fillStyle = "#ffffff";
    const width = nextCanvas.width;
    const height = nextCanvas.height;
    const border = Math.min(
      trimBorderPx,
      Math.floor(Math.min(width, height) / 4),
    );
    if (border > 0) {
      context.fillRect(0, 0, width, border);
      context.fillRect(0, height - border, width, border);
      context.fillRect(0, 0, border, height);
      context.fillRect(width - border, 0, border, height);
    }
  }

  return nextCanvas;
};

const buildOcrCandidates = (baseCanvas: HTMLCanvasElement): OcrCandidate[] => {
  const insetPx = Math.max(
    2,
    Math.round(Math.min(baseCanvas.width, baseCanvas.height) * 0.12),
  );
  const focusedCanvas = makeInsetCanvas(baseCanvas, insetPx);
  const candidates: OcrCandidate[] = [
    { canvas: focusedCanvas, psm: "6", focus: "center" },
    { canvas: focusedCanvas, psm: "7", focus: "center" },
    { canvas: baseCanvas, psm: "6", focus: "full" },
  ];

  const upscaled = makeScaledCanvas(focusedCanvas, 2);
  if (upscaled) {
    candidates.push({ canvas: upscaled, psm: "6", focus: "center" });
    candidates.push({ canvas: upscaled, psm: "7", focus: "center" });
    // Keep a single-word pass for compact labels, but avoid single-char mode.
    candidates.push({ canvas: upscaled, psm: "8", focus: "center" });

    const binary160 = makeBinarizedCanvas(upscaled, {
      threshold: 160,
      trimBorderPx: 3,
    });
    if (binary160) {
      candidates.push({ canvas: binary160, psm: "7", focus: "center" });
      candidates.push({ canvas: binary160, psm: "8", focus: "center" });
    }

    const binary185 = makeBinarizedCanvas(upscaled, {
      threshold: 185,
      trimBorderPx: 3,
    });
    if (binary185) {
      candidates.push({ canvas: binary185, psm: "7", focus: "center" });
      candidates.push({ canvas: binary185, psm: "8", focus: "center" });
    }
  }

  return candidates;
};

const normalizeNumericToken = (token: string) => {
  if (!token) {
    return token;
  }
  // Only normalize tokens that already look numeric-ish.
  const numericish = /^[0-9Il|OoSsBbZz]{1,6}$/.test(token);
  if (!numericish) {
    return token;
  }
  return token
    .replace(/[I|l]/g, "1")
    .replace(/[Oo]/g, "0")
    .replace(/[Ss]/g, "5")
    .replace(/[Bb]/g, "8")
    .replace(/[Zz]/g, "2");
};

const normalizeRecognizedText = (title: string) => {
  if (!title) {
    return title;
  }
  const tokens = title.split(/\s+/).filter(Boolean);
  const normalizedTokens: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const previous = index > 0 ? tokens[index - 1] : "";
    if (/^room$/i.test(previous) || /^\d/.test(token) || /[Il|OoSsBbZz]/.test(token)) {
      normalizedTokens.push(normalizeNumericToken(token));
    } else {
      normalizedTokens.push(token);
    }
  }
  return normalizedTokens.join(" ");
};

const scoreRecognizedText = ({
  title,
  confidence,
  focus,
}: {
  title: string;
  confidence: number;
  focus: "center" | "full";
}) => {
  const length = title.length;
  const hasDigit = /\d/.test(title);
  const hasMultipleWords = title.includes(" ");
  const hasRoomNumberPattern = /\broom\s+\d{1,4}\b/i.test(title);
  const allCapsShort = /^[A-Z]{1,3}$/.test(title);
  const hasCommonLabelWord =
    /\b(room|studio|desk|office|booking|workshop)\b/i.test(title);

  let score = confidence;
  score += Math.min(length, 36) * 1.2;
  if (hasDigit) {
    score += 10;
  }
  if (hasMultipleWords) {
    score += 6;
  }
  if (hasCommonLabelWord) {
    score += 10;
  }
  if (hasRoomNumberPattern) {
    score += 18;
  }
  if (allCapsShort) {
    score -= 20;
  }
  if (focus === "center") {
    score += 8;
  } else {
    score -= 6;
  }
  return score;
};

const isLikelyUsefulRecognizedText = ({
  title,
  confidence,
}: {
  title: string;
  confidence: number;
}) => {
  const letters = (title.match(/[A-Za-z]/g) ?? []).length;
  const digits = (title.match(/\d/g) ?? []).length;
  const alnumCount = letters + digits;
  const wordCount = title.split(/\s+/).filter(Boolean).length;
  const isPureShortCaps = /^[A-Z]{1,3}$/.test(title);
  const isPureNumber = /^\d{1,4}$/.test(title);
  const hasCommonLabelWord =
    /\b(room|studio|desk|office|booking|workshop|reception|lobby|hall|wc|toilet)\b/i.test(
      title,
    );

  if (alnumCount === 0) {
    return false;
  }
  if (confidence < 25 && alnumCount <= 6) {
    return false;
  }
  if (isPureShortCaps && confidence < 80) {
    return false;
  }
  if (wordCount === 1 && letters <= 2 && digits === 0 && !hasCommonLabelWord) {
    return false;
  }
  if (isPureNumber) {
    return confidence >= 35;
  }
  if (letters > 0 && digits === 0 && wordCount === 1 && letters <= 3) {
    return confidence >= 78 || hasCommonLabelWord;
  }
  return true;
};

type DetectTextPointInRegionParams = {
  canvas: HTMLCanvasElement;
  image: HTMLImageElement;
  imageSize: { width: number; height: number };
  regionPoints: Point[];
  outputPoint: Point;
  polygonId: number | null;
};

export const detectTextPointInRegionFromImage = async ({
  canvas,
  image,
  imageSize,
  regionPoints,
  outputPoint,
  polygonId,
}: DetectTextPointInRegionParams): Promise<TextPoint | null> => {
  if (regionPoints.length < 3) {
    return null;
  }

  canvas.width = imageSize.width;
  canvas.height = imageSize.height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Could not initialize canvas context.");
  }
  context.drawImage(image, 0, 0, imageSize.width, imageSize.height);

  let source: cv.Mat | null = null;
  let mask: cv.Mat | null = null;
  let maskedOnWhite: cv.Mat | null = null;
  let roi: cv.Mat | null = null;
  let regionContour: cv.Mat | null = null;
  let contours: cv.MatVector | null = null;

  try {
    source = cv.imread(canvas);
    const src = source;
    mask = cv.Mat.zeros(src.rows, src.cols, cv.CV_8UC1);
    maskedOnWhite = new cv.Mat(
      src.rows,
      src.cols,
      src.type(),
      new cv.Scalar(255, 255, 255, 255),
    );

    const contourData = new Int32Array(
      regionPoints.flatMap((point) => [
        clamp(Math.round(point.x), 0, src.cols - 1),
        clamp(Math.round(point.y), 0, src.rows - 1),
      ]),
    );
    regionContour = cv.matFromArray(
      regionPoints.length,
      1,
      cv.CV_32SC2,
      contourData,
    );
    contours = new cv.MatVector();
    contours.push_back(regionContour);

    cv.fillPoly(mask, contours, new cv.Scalar(255));
    src.copyTo(maskedOnWhite, mask);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const point of regionPoints) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
    const padding = 3;
    const x = clamp(Math.floor(minX) - padding, 0, src.cols - 1);
    const y = clamp(Math.floor(minY) - padding, 0, src.rows - 1);
    const right = clamp(Math.ceil(maxX) + padding, 0, src.cols - 1);
    const bottom = clamp(Math.ceil(maxY) + padding, 0, src.rows - 1);
    const width = Math.max(1, right - x + 1);
    const height = Math.max(1, bottom - y + 1);

    roi = maskedOnWhite.roi(new cv.Rect(x, y, width, height));
    const cropCanvas = document.createElement("canvas");
    cropCanvas.width = width;
    cropCanvas.height = height;
    cv.imshow(cropCanvas, roi);

    const worker = await getOcrWorker();
    const candidates = buildOcrCandidates(cropCanvas);
    const aggregated = new Map<
      string,
      { title: string; confidence: number; score: number; hits: number }
    >();

    for (const candidate of candidates) {
      await worker.setParameters({
        tessedit_pageseg_mode: candidate.psm,
        preserve_interword_spaces: "1",
      });
      const recognized = await worker.recognize(candidate.canvas);
      const title = normalizeRecognizedText(
        cleanRecognizedText(recognized.data?.text ?? ""),
      );
      if (!title) {
        continue;
      }
      const confidence = recognized.data?.confidence ?? 0;
      const score = scoreRecognizedText({
        title,
        confidence,
        focus: candidate.focus,
      });
      const previous = aggregated.get(title);
      if (previous) {
        aggregated.set(title, {
          title,
          confidence: Math.max(previous.confidence, confidence),
          score: previous.score + score,
          hits: previous.hits + 1,
        });
      } else {
        aggregated.set(title, {
          title,
          confidence,
          score,
          hits: 1,
        });
      }
    }

    const ranked = [...aggregated.values()].sort((left, right) => {
      const leftScore = left.score + left.hits * 5;
      const rightScore = right.score + right.hits * 5;
      return rightScore - leftScore;
    });
    const bestResult = ranked[0] ?? null;
    if (!bestResult) {
      return null;
    }
    if (
      !isLikelyUsefulRecognizedText({
        title: bestResult.title,
        confidence: bestResult.confidence,
      })
    ) {
      return null;
    }

    return {
      id: 0,
      point: outputPoint,
      title: bestResult.title,
      confidence: bestResult.confidence,
      polygonId,
      bbox: { x, y, width, height },
      enabled: true,
    };
  } finally {
    source?.delete();
    mask?.delete();
    maskedOnWhite?.delete();
    roi?.delete();
    regionContour?.delete();
    contours?.delete();
  }
};
