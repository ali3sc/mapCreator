import cv from "@techstark/opencv-js";
import type { DetectionSettings, PixelCorners, Point, Polygon } from "./types";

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

  const extractBoundingBoxPolygons = (mask: cv.Mat, source: cv.Mat): Polygon[] => {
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
      new cv.Point(source.cols - 1 - borderInset, source.rows - 1 - borderInset),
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

  const extractBoundingBoxPolygons = (mask: cv.Mat, source: cv.Mat): Polygon[] => {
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
