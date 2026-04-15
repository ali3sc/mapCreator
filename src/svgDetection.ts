import type {
  Point,
  Polygon,
  SvgDetectionResult,
  SvgPolygonCandidate,
  SvgTextCandidate,
} from "./types";

type Matrix2D = {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
};

const identityMatrix = (): Matrix2D => ({
  a: 1,
  b: 0,
  c: 0,
  d: 1,
  e: 0,
  f: 0,
});

const multiplyMatrix = (left: Matrix2D, right: Matrix2D): Matrix2D => ({
  a: left.a * right.a + left.c * right.b,
  b: left.b * right.a + left.d * right.b,
  c: left.a * right.c + left.c * right.d,
  d: left.b * right.c + left.d * right.d,
  e: left.a * right.e + left.c * right.f + left.e,
  f: left.b * right.e + left.d * right.f + left.f,
});

const transformPoint = (point: Point, matrix: Matrix2D): Point => ({
  x: point.x * matrix.a + point.y * matrix.c + matrix.e,
  y: point.x * matrix.b + point.y * matrix.d + matrix.f,
});

const toFiniteNumber = (value: string | null | undefined) => {
  if (!value) {
    return null;
  }
  const cleaned = value.trim().replace(/px$/i, "");
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : null;
};

const parseFirstCoordinate = (value: string | null | undefined) => {
  if (!value) {
    return null;
  }
  const parts = value
    .trim()
    .split(/[\s,]+/)
    .map((part) => Number(part.replace(/px$/i, "")))
    .filter((part) => Number.isFinite(part));
  return parts.length > 0 ? parts[0] : null;
};

const parseStyle = (value: string | null) => {
  if (!value) {
    return new Map<string, string>();
  }
  const entries = value
    .split(";")
    .map((chunk) => chunk.trim())
    .filter(Boolean);
  const map = new Map<string, string>();
  for (const entry of entries) {
    const [key, raw] = entry.split(":");
    if (!key || !raw) {
      continue;
    }
    map.set(key.trim().toLowerCase(), raw.trim());
  }
  return map;
};

const parseTransform = (
  value: string | null,
  warnings: Set<string>,
): Matrix2D => {
  if (!value) {
    return identityMatrix();
  }
  const input = value.trim();
  if (!input) {
    return identityMatrix();
  }

  const transformRegex = /([a-zA-Z]+)\(([^)]+)\)/g;
  let matrix = identityMatrix();
  let match: RegExpExecArray | null = null;
  while ((match = transformRegex.exec(input))) {
    const fn = match[1].toLowerCase();
    const args = match[2]
      .split(/[\s,]+/)
      .map((part) => Number(part))
      .filter((part) => Number.isFinite(part));
    let next = identityMatrix();
    if (fn === "matrix" && args.length >= 6) {
      next = {
        a: args[0],
        b: args[1],
        c: args[2],
        d: args[3],
        e: args[4],
        f: args[5],
      };
    } else if (fn === "translate" && args.length >= 1) {
      next = {
        a: 1,
        b: 0,
        c: 0,
        d: 1,
        e: args[0],
        f: args[1] ?? 0,
      };
    } else if (fn === "scale" && args.length >= 1) {
      const yScale = args[1] ?? args[0];
      next = {
        a: args[0],
        b: 0,
        c: 0,
        d: yScale,
        e: 0,
        f: 0,
      };
    } else if (fn === "rotate" && args.length >= 1) {
      const angle = (args[0] * Math.PI) / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const cx = args[1] ?? 0;
      const cy = args[2] ?? 0;
      const rotateMat = {
        a: cos,
        b: sin,
        c: -sin,
        d: cos,
        e: 0,
        f: 0,
      };
      const translateTo = {
        a: 1,
        b: 0,
        c: 0,
        d: 1,
        e: cx,
        f: cy,
      };
      const translateBack = {
        a: 1,
        b: 0,
        c: 0,
        d: 1,
        e: -cx,
        f: -cy,
      };
      next = multiplyMatrix(
        translateTo,
        multiplyMatrix(rotateMat, translateBack),
      );
    } else {
      warnings.add(`Unsupported transform "${fn}" skipped.`);
      continue;
    }
    matrix = multiplyMatrix(matrix, next);
  }
  return matrix;
};

const parseViewBox = (rawViewBox: string | null) => {
  if (!rawViewBox) {
    return null;
  }
  const values = rawViewBox
    .trim()
    .split(/[\s,]+/)
    .map((part) => Number(part));
  if (values.length < 4 || values.some((value) => !Number.isFinite(value))) {
    return null;
  }
  return {
    minX: values[0],
    minY: values[1],
    width: values[2],
    height: values[3],
  };
};

const parsePoints = (rawPoints: string): Point[] => {
  const values = rawPoints
    .trim()
    .split(/[\s,]+/)
    .map((part) => Number(part))
    .filter((part) => Number.isFinite(part));
  const points: Point[] = [];
  for (let index = 0; index + 1 < values.length; index += 2) {
    points.push({ x: values[index], y: values[index + 1] });
  }
  return points;
};

const parsePathData = (rawPath: string, warnings: Set<string>): Point[][] => {
  if (!rawPath.trim()) {
    return [];
  }
  const tokens = [
    ...rawPath.matchAll(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi),
  ].map((match) => match[0]);
  const paths: Point[][] = [];
  let index = 0;
  let current: Point = { x: 0, y: 0 };
  let subPathStart: Point = { x: 0, y: 0 };
  let currentPath: Point[] = [];
  let command = "";

  const readNumber = () => {
    if (index >= tokens.length) {
      return null;
    }
    const token = tokens[index];
    if (/^[a-zA-Z]$/.test(token)) {
      return null;
    }
    const number = Number(token);
    if (!Number.isFinite(number)) {
      return null;
    }
    index += 1;
    return number;
  };

  while (index < tokens.length) {
    const token = tokens[index];
    if (/^[a-zA-Z]$/.test(token)) {
      command = token;
      index += 1;
    } else if (!command) {
      index += 1;
      continue;
    }

    const lower = command.toLowerCase();
    const isRelative = command === lower;

    if (!["m", "l", "h", "v", "z"].includes(lower)) {
      warnings.add(`Unsupported path command "${command}" skipped.`);
      return [];
    }

    if (lower === "z") {
      if (currentPath.length >= 3) {
        paths.push([...currentPath]);
      }
      current = { ...subPathStart };
      currentPath = [];
      command = "";
      continue;
    }

    if (lower === "m" || lower === "l") {
      const x = readNumber();
      const y = readNumber();
      if (x === null || y === null) {
        break;
      }
      const nextPoint = isRelative
        ? { x: current.x + x, y: current.y + y }
        : { x, y };
      if (lower === "m") {
        // Open previous subpath is intentionally ignored unless it closes.
        currentPath = [nextPoint];
        subPathStart = { ...nextPoint };
        command = isRelative ? "l" : "L";
      } else {
        currentPath.push(nextPoint);
      }
      current = nextPoint;
      continue;
    }

    if (lower === "h") {
      const x = readNumber();
      if (x === null) {
        break;
      }
      const nextPoint = isRelative
        ? { x: current.x + x, y: current.y }
        : { x, y: current.y };
      currentPath.push(nextPoint);
      current = nextPoint;
      continue;
    }

    if (lower === "v") {
      const y = readNumber();
      if (y === null) {
        break;
      }
      const nextPoint = isRelative
        ? { x: current.x, y: current.y + y }
        : { x: current.x, y };
      currentPath.push(nextPoint);
      current = nextPoint;
    }
  }

  // Accept only closed/looped paths to avoid turning stroke hatch lines
  // into filled polygons.
  if (currentPath.length >= 4) {
    const first = currentPath[0];
    const last = currentPath[currentPath.length - 1];
    const dx = first.x - last.x;
    const dy = first.y - last.y;
    const closesLoop = dx * dx + dy * dy <= 1;
    if (closesLoop) {
      paths.push([...currentPath.slice(0, -1)]);
    }
  }
  return paths;
};

const computeArea = (points: Point[]) => {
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

const getTextAnchorPoint = (element: Element): Point | null => {
  const ownX = parseFirstCoordinate(element.getAttribute("x"));
  const ownY = parseFirstCoordinate(element.getAttribute("y"));
  if (ownX !== null && ownY !== null) {
    return { x: ownX, y: ownY };
  }

  // Many SVG exports put text coordinates on nested tspans.
  const tspans = Array.from(element.getElementsByTagName("tspan"));
  for (const tspan of tspans) {
    const x = parseFirstCoordinate(tspan.getAttribute("x"));
    const y = parseFirstCoordinate(tspan.getAttribute("y"));
    if (x !== null || y !== null) {
      return {
        x: x ?? ownX ?? 0,
        y: y ?? ownY ?? 0,
      };
    }
  }

  if (ownX !== null || ownY !== null) {
    return { x: ownX ?? 0, y: ownY ?? 0 };
  }
  return null;
};

const pointInPolygon = (point: Point, polygon: Point[]) => {
  let inside = false;
  for (
    let currentIndex = 0, prevIndex = polygon.length - 1;
    currentIndex < polygon.length;
    prevIndex = currentIndex, currentIndex += 1
  ) {
    const current = polygon[currentIndex];
    const previous = polygon[prevIndex];
    const intersects =
      current.y > point.y !== previous.y > point.y &&
      point.x <
        ((previous.x - current.x) * (point.y - current.y)) /
          (previous.y - current.y || Number.EPSILON) +
          current.x;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
};

const polygonCentroid = (points: Point[]) => {
  if (points.length === 0) {
    return { x: 0, y: 0 };
  }
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  return { x: x / points.length, y: y / points.length };
};

const distanceSq = (left: Point, right: Point) => {
  const dx = left.x - right.x;
  const dy = left.y - right.y;
  return dx * dx + dy * dy;
};

export const parseSvgDetectionFromString = (
  svgMarkup: string,
): SvgDetectionResult => {
  const parser = new DOMParser();
  const document = parser.parseFromString(svgMarkup, "image/svg+xml");
  const root = document.documentElement;
  if (!root || root.tagName.toLowerCase() !== "svg") {
    throw new Error("Uploaded file is not a valid SVG document.");
  }

  const warnings = new Set<string>();
  const viewBox = parseViewBox(root.getAttribute("viewBox"));
  const width =
    toFiniteNumber(root.getAttribute("width")) ?? viewBox?.width ?? 0;
  const height =
    toFiniteNumber(root.getAttribute("height")) ?? viewBox?.height ?? 0;

  let effectiveWidth = width;
  let effectiveHeight = height;
  if (effectiveWidth <= 0 || effectiveHeight <= 0) {
    if (viewBox && viewBox.width > 0 && viewBox.height > 0) {
      effectiveWidth = viewBox.width;
      effectiveHeight = viewBox.height;
    } else {
      effectiveWidth = 1000;
      effectiveHeight = 1000;
      warnings.add(
        "SVG has no explicit size or viewBox. Using 1000x1000 fallback.",
      );
    }
  }

  const polygonCandidates: SvgPolygonCandidate[] = [];
  const textNodes: SvgTextCandidate[] = [];
  const unsupportedTags = new Set(["clippath", "mask", "pattern", "use"]);

  const visitNode = (element: Element, inheritedTransform: Matrix2D) => {
    const tagName = element.tagName;
    const lowerTag = tagName.toLowerCase();
    if (unsupportedTags.has(lowerTag)) {
      warnings.add(`Unsupported SVG element "${tagName}" skipped.`);
      return;
    }
    if (lowerTag === "defs") {
      return;
    }

    const style = parseStyle(element.getAttribute("style"));
    const display = (
      element.getAttribute("display") ??
      style.get("display") ??
      ""
    )
      .toLowerCase()
      .trim();
    const visibility = (
      element.getAttribute("visibility") ??
      style.get("visibility") ??
      ""
    )
      .toLowerCase()
      .trim();
    if (display === "none" || visibility === "hidden") {
      return;
    }

    const localTransform = parseTransform(
      element.getAttribute("transform"),
      warnings,
    );
    const transform = multiplyMatrix(inheritedTransform, localTransform);

    if (lowerTag === "rect") {
      const x = toFiniteNumber(element.getAttribute("x")) ?? 0;
      const y = toFiniteNumber(element.getAttribute("y")) ?? 0;
      const w = toFiniteNumber(element.getAttribute("width")) ?? 0;
      const h = toFiniteNumber(element.getAttribute("height")) ?? 0;
      if (w > 0 && h > 0) {
        const rawPoints: Point[] = [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ];
        const points = rawPoints.map((point) =>
          transformPoint(point, transform),
        );
        if (computeArea(points) > 1) {
          polygonCandidates.push({
            id:
              element.getAttribute("id") ??
              `rect-${polygonCandidates.length + 1}`,
            source: "rect",
            points,
            fill: element.getAttribute("fill") ?? style.get("fill") ?? null,
            stroke:
              element.getAttribute("stroke") ?? style.get("stroke") ?? null,
          });
        }
      }
    } else if (lowerTag === "polygon") {
      const rawPoints = parsePoints(element.getAttribute("points") ?? "");
      if (rawPoints.length >= 3) {
        const points = rawPoints.map((point) =>
          transformPoint(point, transform),
        );
        if (computeArea(points) > 1) {
          polygonCandidates.push({
            id:
              element.getAttribute("id") ??
              `polygon-${polygonCandidates.length + 1}`,
            source: "polygon",
            points,
            fill: element.getAttribute("fill") ?? style.get("fill") ?? null,
            stroke:
              element.getAttribute("stroke") ?? style.get("stroke") ?? null,
          });
        }
      }
    } else if (lowerTag === "path") {
      const rawPath = element.getAttribute("d") ?? "";
      const fillRaw = element.getAttribute("fill") ?? style.get("fill") ?? null;
      if (fillRaw?.trim().toLowerCase() === "none") {
        return;
      }
      const paths = parsePathData(rawPath, warnings);
      for (let pathIndex = 0; pathIndex < paths.length; pathIndex += 1) {
        const rawPoints = paths[pathIndex];
        const points = rawPoints.map((point) =>
          transformPoint(point, transform),
        );
        if (computeArea(points) <= 1) {
          continue;
        }
        polygonCandidates.push({
          id:
            element.getAttribute("id") ??
            `path-${polygonCandidates.length + 1}-${pathIndex + 1}`,
          source: "path",
          points,
          fill: fillRaw,
          stroke: element.getAttribute("stroke") ?? style.get("stroke") ?? null,
        });
      }
    } else if (lowerTag === "text") {
      const value = element.textContent?.replace(/\s+/g, " ").trim() ?? "";
      const anchor = getTextAnchorPoint(element);
      if (value && anchor) {
        textNodes.push({
          id: element.getAttribute("id") ?? `text-${textNodes.length + 1}`,
          value,
          point: transformPoint(anchor, transform),
        });
      }
    }

    for (const child of Array.from(element.children)) {
      visitNode(child, transform);
    }
  };

  visitNode(root, identityMatrix());

  return {
    width: effectiveWidth,
    height: effectiveHeight,
    polygons: polygonCandidates,
    textNodes,
    warnings: [...warnings],
  };
};

export const toPolygonsFromSvgCandidates = (
  polygons: SvgPolygonCandidate[],
): Polygon[] => {
  const normalized = polygons
    .map((polygon) => ({
      points: polygon.points,
      area: computeArea(polygon.points),
    }))
    .filter((polygon) => polygon.points.length >= 3 && polygon.area > 1)
    .sort((left, right) => right.area - left.area);
  return normalized.map((polygon, index) => ({
    id: index + 1,
    points: polygon.points,
    area: polygon.area,
    enabled: true,
  }));
};

export const findBestSvgTextCandidate = (
  regionPoints: Point[],
  textNodes: SvgTextCandidate[],
): SvgTextCandidate | null => {
  if (regionPoints.length < 3 || textNodes.length === 0) {
    return null;
  }
  const inside = textNodes.filter((candidate) =>
    pointInPolygon(candidate.point, regionPoints),
  );
  if (inside.length === 1) {
    return inside[0];
  }
  if (inside.length > 1) {
    const center = polygonCentroid(regionPoints);
    return inside.sort(
      (left, right) =>
        distanceSq(left.point, center) - distanceSq(right.point, center),
    )[0];
  }
  const center = polygonCentroid(regionPoints);
  return textNodes.sort(
    (left, right) =>
      distanceSq(left.point, center) - distanceSq(right.point, center),
  )[0];
};
