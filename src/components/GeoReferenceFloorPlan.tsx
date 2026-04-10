import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Point } from "../types";

type CornerKey = "topLeft" | "topRight" | "bottomRight" | "bottomLeft";
type CornerCoords = { lat: number; lon: number };

type Props = {
  imageUrl: string | null;
  referenceImageSize?: { width: number; height: number } | null;
  onClose: () => void;
  onCornersPicked: (corners: {
    geoCorners: {
      topLeft: CornerCoords;
      topRight: CornerCoords;
      bottomRight: CornerCoords;
      bottomLeft: CornerCoords;
    };
    pixelCorners: {
      topLeft: Point;
      topRight: Point;
      bottomRight: Point;
      bottomLeft: Point;
    };
  }) => void;
};

type PickedCorner = {
  geo: CornerCoords;
  pixel: Point;
  ui: Point;
};

type OverlayRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};
type SearchResult = {
  placeId: string;
  displayName: string;
  lat: number;
  lon: number;
};

const CORNER_ORDER: CornerKey[] = [
  "topLeft",
  "topRight",
  "bottomRight",
  "bottomLeft",
];

const CORNER_LABELS: Record<CornerKey, string> = {
  topLeft: "Top-left",
  topRight: "Top-right",
  bottomRight: "Bottom-right",
  bottomLeft: "Bottom-left",
};

const CORNER_COLORS: Record<CornerKey, string> = {
  topLeft: "#3b82f6",
  topRight: "#22c55e",
  bottomRight: "#f59e0b",
  bottomLeft: "#ef4444",
};

const OSM_RASTER_STYLE = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    },
  },
  layers: [{ id: "osm-basemap", type: "raster", source: "osm" }],
} as const;

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

export function GeoReferenceFloorPlan({
  imageUrl,
  referenceImageSize = null,
  onClose,
  onCornersPicked,
}: Props) {
  const mapCanvasRef = useRef<HTMLDivElement>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const activePickingRef = useRef<CornerKey | null>(null);

  const [mapLoaded, setMapLoaded] = useState(false);
  const [overlayFit, setOverlayFit] = useState(0.8);
  const [overlayOpacity, setOverlayOpacity] = useState(0.72);
  const [mapBearing, setMapBearingState] = useState(0);
  const [loadedImageSize, setLoadedImageSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [canvasSize, setCanvasSize] = useState<{
    width: number;
    height: number;
  }>({
    width: 0,
    height: 0,
  });
  const [activePicking, setActivePicking] = useState<CornerKey | null>(null);
  const [pickedCorners, setPickedCorners] = useState<
    Partial<Record<CornerKey, PickedCorner>>
  >({});
  const [searchQuery, setSearchQuery] = useState("");
  const [searchStatus, setSearchStatus] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);

  useEffect(() => {
    activePickingRef.current = activePicking;
  }, [activePicking]);

  useEffect(() => {
    if (!imageUrl) {
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const width = img.naturalWidth || 1024;
      const height = img.naturalHeight || 1024;
      setLoadedImageSize({ width, height });
    };
    img.src = imageUrl;
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  const imageSize = useMemo(() => {
    if (
      referenceImageSize &&
      referenceImageSize.width > 0 &&
      referenceImageSize.height > 0
    ) {
      return referenceImageSize;
    }
    return loadedImageSize;
  }, [loadedImageSize, referenceImageSize]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) {
      return;
    }
    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: OSM_RASTER_STYLE as unknown as maplibregl.StyleSpecification,
      center: [0, 0],
      zoom: 2,
      bearing: 0,
      pitch: 0,
      maxPitch: 0,
      pitchWithRotate: false,
      rollEnabled: false,
    });
    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: false }),
      "top-right",
    );
    map.dragRotate.enable();
    map.touchZoomRotate.enableRotation();
    const mapWithOptionalPitchHandlers = map as maplibregl.Map & {
      touchPitch?: { disable: () => void };
      dragRotate: {
        disablePitch?: () => void;
      };
      touchZoomRotate: {
        disablePitch?: () => void;
      };
    };
    mapWithOptionalPitchHandlers.touchPitch?.disable?.();
    mapWithOptionalPitchHandlers.dragRotate.disablePitch?.();
    mapWithOptionalPitchHandlers.touchZoomRotate.disablePitch?.();

    // Make wheel/trackpad zoom gentler for precise alignment.
    const scrollZoom = map.scrollZoom as maplibregl.ScrollZoomHandler & {
      setWheelZoomRate?: (rate: number) => void;
      setZoomRate?: (rate: number) => void;
    };
    if (typeof scrollZoom.setWheelZoomRate === "function") {
      scrollZoom.setWheelZoomRate(1 / 900);
    }
    if (typeof scrollZoom.setZoomRate === "function") {
      scrollZoom.setZoomRate(1 / 150);
    }
    const keepPitchFlat = () => {
      if (map.getPitch() !== 0) {
        map.setPitch(0);
      }
    };
    map.on("pitch", keepPitchFlat);
    map.on("load", () => setMapLoaded(true));
    map.on("rotate", () => {
      setMapBearingState(map.getBearing());
      keepPitchFlat();
    });
    mapRef.current = map;

    const zoomInButton =
      mapContainerRef.current.querySelector<HTMLButtonElement>(
        ".maplibregl-ctrl-zoom-in",
      );
    const zoomOutButton =
      mapContainerRef.current.querySelector<HTMLButtonElement>(
        ".maplibregl-ctrl-zoom-out",
      );
    const handleFineZoom = (direction: 1 | -1) => (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const nextZoom = clamp(map.getZoom() + direction * 0.05, 0, 22);
      map.easeTo({ zoom: nextZoom, duration: 120 });
    };
    const onZoomIn = handleFineZoom(1);
    const onZoomOut = handleFineZoom(-1);
    zoomInButton?.addEventListener("click", onZoomIn, true);
    zoomOutButton?.addEventListener("click", onZoomOut, true);

    return () => {
      zoomInButton?.removeEventListener("click", onZoomIn, true);
      zoomOutButton?.removeEventListener("click", onZoomOut, true);
      map.off("pitch", keepPitchFlat);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapCanvasRef.current) {
      return;
    }
    const element = mapCanvasRef.current;
    const update = () => {
      const rect = element.getBoundingClientRect();
      setCanvasSize({
        width: Math.max(1, Math.round(rect.width)),
        height: Math.max(1, Math.round(rect.height)),
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  const overlayRect = useMemo<OverlayRect | null>(() => {
    if (!imageSize || canvasSize.width <= 0 || canvasSize.height <= 0) {
      return null;
    }
    const imageAspect = imageSize.width / Math.max(imageSize.height, 1);
    let width = canvasSize.width * overlayFit;
    let height = width / imageAspect;
    if (height > canvasSize.height * overlayFit) {
      height = canvasSize.height * overlayFit;
      width = height * imageAspect;
    }
    const x = (canvasSize.width - width) / 2;
    const y = (canvasSize.height - height) / 2;
    return { x, y, width, height };
  }, [canvasSize, imageSize, overlayFit]);

  const allPicked = CORNER_ORDER.every((key) => pickedCorners[key]);

  const setMapBearing = (value: number) => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    map.setBearing(value);
  };

  const focusSearchResult = (result: SearchResult) => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    map.flyTo({
      center: [result.lon, result.lat],
      zoom: Math.max(map.getZoom(), 17),
      essential: true,
    });
    setSearchStatus(`Centered on: ${result.displayName}`);
  };

  const handleSearch = async () => {
    const query = searchQuery.trim();
    if (!query) {
      setSearchStatus("Type a place or address to search.");
      setSearchResults([]);
      return;
    }
    setIsSearching(true);
    setSearchStatus("Searching...");
    try {
      const params = new URLSearchParams({
        q: query,
        format: "jsonv2",
        limit: "6",
      });
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?${params.toString()}`,
      );
      if (!response.ok) {
        throw new Error(`Search failed (${response.status}).`);
      }
      const payload = (await response.json()) as Array<{
        place_id?: number | string;
        display_name?: string;
        lat?: string;
        lon?: string;
      }>;
      const results = payload
        .map((item) => {
          const lat = Number(item.lat);
          const lon = Number(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
            return null;
          }
          return {
            placeId: String(item.place_id ?? `${lat}:${lon}`),
            displayName:
              item.display_name ?? `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
            lat,
            lon,
          } satisfies SearchResult;
        })
        .filter((item): item is SearchResult => item !== null);

      setSearchResults(results);
      if (results.length === 0) {
        setSearchStatus("No results found. Try a broader query.");
        return;
      }
      focusSearchResult(results[0]);
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Search failed.";
      setSearchStatus(message);
      setSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  const handleOverlayClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const currentPick = activePickingRef.current;
    const map = mapRef.current;
    if (!currentPick || !overlayRect || !map || !imageSize) {
      return;
    }
    const overlayEl = overlayRef.current;
    const canvasEl = mapCanvasRef.current;
    if (!overlayEl || !canvasEl) {
      return;
    }
    const overlayBounds = overlayEl.getBoundingClientRect();
    const canvasBounds = canvasEl.getBoundingClientRect();
    const localX = clamp(
      event.clientX - overlayBounds.left,
      0,
      overlayBounds.width,
    );
    const localY = clamp(
      event.clientY - overlayBounds.top,
      0,
      overlayBounds.height,
    );

    const pixel = {
      x: (localX / Math.max(overlayBounds.width, 1)) * imageSize.width,
      y: (localY / Math.max(overlayBounds.height, 1)) * imageSize.height,
    };

    const screenX = event.clientX - canvasBounds.left;
    const screenY = event.clientY - canvasBounds.top;
    const lngLat = map.unproject([screenX, screenY]);

    setPickedCorners((previous) => ({
      ...previous,
      [currentPick]: {
        geo: { lat: lngLat.lat, lon: lngLat.lng },
        pixel,
        ui: { x: localX, y: localY },
      },
    }));
    setActivePicking(null);
  };

  const resetCorner = (key: CornerKey) => {
    setPickedCorners((previous) => {
      const next = { ...previous };
      delete next[key];
      return next;
    });
    setActivePicking((previous) => (previous === key ? null : previous));
  };

  const resetAll = () => {
    setPickedCorners({});
    setActivePicking(null);
  };

  const handleConfirm = () => {
    if (!allPicked) return;
    onCornersPicked({
      geoCorners: {
        topLeft: pickedCorners.topLeft!.geo,
        topRight: pickedCorners.topRight!.geo,
        bottomRight: pickedCorners.bottomRight!.geo,
        bottomLeft: pickedCorners.bottomLeft!.geo,
      },
      pixelCorners: {
        topLeft: pickedCorners.topLeft!.pixel,
        topRight: pickedCorners.topRight!.pixel,
        bottomRight: pickedCorners.bottomRight!.pixel,
        bottomLeft: pickedCorners.bottomLeft!.pixel,
      },
    });
    onClose();
  };

  const nextCorner = CORNER_ORDER.find((key) => !pickedCorners[key]) ?? null;
  const hint = activePicking
    ? `Click on the overlay image: ${CORNER_LABELS[activePicking]}`
    : nextCorner
      ? `Align map under image, then pick ${CORNER_LABELS[nextCorner]}`
      : "All points picked. Confirm to apply.";

  return (
    <section className="panel map-editor-panel">
      <div className="map-editor-toolbar">
        <h2>Geo-reference Floorplan</h2>
        <div className="button-group">
          <span className="muted" style={{ fontSize: 13, alignSelf: "center" }}>
            {hint}
          </span>
          <button
            type="button"
            onClick={resetAll}
            disabled={Object.keys(pickedCorners).length === 0}
          >
            Reset all
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!allPicked}
            className={allPicked ? "active" : ""}
          >
            Confirm &amp; apply
          </button>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      <div className="map-editor-layout">
        <div ref={mapCanvasRef} className="map-canvas georef-layer-stack">
          <div ref={mapContainerRef} className="georef-map-layer" />
          {imageUrl && overlayRect ? (
            <div
              ref={overlayRef}
              className={`georef-image-overlay${activePicking ? " georef-image-overlay-pick" : ""}`}
              style={{
                left: `${overlayRect.x}px`,
                top: `${overlayRect.y}px`,
                width: `${overlayRect.width}px`,
                height: `${overlayRect.height}px`,
                opacity: overlayOpacity,
                pointerEvents: activePicking ? "auto" : "none",
              }}
              onClick={handleOverlayClick}
            >
              <img src={imageUrl} alt="Overlay floorplan" draggable={false} />
              {CORNER_ORDER.map((key) => {
                const marker = pickedCorners[key];
                if (!marker) return null;
                return (
                  <div
                    key={key}
                    className="georef-overlay-point"
                    style={{
                      left: `${marker.ui.x}px`,
                      top: `${marker.ui.y}px`,
                      background: CORNER_COLORS[key],
                    }}
                    title={CORNER_LABELS[key]}
                  >
                    {CORNER_LABELS[key].slice(0, 2).toUpperCase()}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>

        <aside className="map-sidepanel">
          <h3>Map controls</h3>
          <div className="panel-block georef-transform-controls">
            <label>
              <span>Search location</span>
              <div className="georef-search-row">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void handleSearch();
                    }
                  }}
                  placeholder="Address, city, landmark..."
                />
                <button
                  type="button"
                  onClick={() => void handleSearch()}
                  disabled={isSearching}
                >
                  {isSearching ? "..." : "Search"}
                </button>
              </div>
            </label>
            {searchStatus ? (
              <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                {searchStatus}
              </p>
            ) : null}
            {searchResults.length > 1 ? (
              <div className="georef-search-results">
                {searchResults.slice(0, 5).map((result) => (
                  <button
                    key={result.placeId}
                    type="button"
                    className="georef-search-result-button"
                    onClick={() => focusSearchResult(result)}
                  >
                    {result.displayName}
                  </button>
                ))}
              </div>
            ) : null}

            <label>
              <span>Overlay size</span>
              <input
                type="range"
                min={0.35}
                max={1}
                step={0.01}
                value={overlayFit}
                onChange={(event) => setOverlayFit(Number(event.target.value))}
              />
            </label>
            <label>
              <span>Overlay opacity</span>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.01}
                value={overlayOpacity}
                onChange={(event) =>
                  setOverlayOpacity(Number(event.target.value))
                }
              />
            </label>
            <div className="georef-transform-row">
              <button
                type="button"
                onClick={() => setMapBearing(mapBearing - 5)}
              >
                Rotate map -5deg
              </button>
              <button
                type="button"
                onClick={() => setMapBearing(mapBearing + 5)}
              >
                Rotate map +5deg
              </button>
            </div>
            <button type="button" onClick={() => setMapBearing(0)}>
              Reset map rotation
            </button>
            <p className="muted" style={{ fontSize: 12, margin: 0 }}>
              Pan/zoom/rotate the map until it aligns under the static image.
              Use right-drag (or trackpad rotate) plus compass/rotation buttons.
            </p>
          </div>

          <h3>Pick 4 points on image</h3>
          <div className="georef-corner-list">
            {CORNER_ORDER.map((key) => (
              <div
                key={key}
                className={`georef-corner-row${activePicking === key ? " georef-picking" : ""}`}
              >
                <div className="georef-corner-header">
                  <span
                    className="georef-corner-dot"
                    style={{ background: CORNER_COLORS[key] }}
                  />
                  <span className="georef-corner-label">
                    {CORNER_LABELS[key]}
                  </span>
                </div>
                <span className="muted georef-corner-coords">
                  {pickedCorners[key]
                    ? `${pickedCorners[key]!.geo.lat.toFixed(5)}, ${pickedCorners[key]!.geo.lon.toFixed(5)}`
                    : "Not set"}
                </span>
                <span className="muted georef-corner-coords">
                  {pickedCorners[key]
                    ? `px: ${pickedCorners[key]!.pixel.x.toFixed(1)}, ${pickedCorners[key]!.pixel.y.toFixed(1)}`
                    : "px: -"}
                </span>
                <div className="georef-corner-actions">
                  <button
                    type="button"
                    className={activePicking === key ? "active" : ""}
                    onClick={() =>
                      setActivePicking((previous) =>
                        previous === key ? null : key,
                      )
                    }
                    disabled={!imageUrl || !mapLoaded}
                  >
                    {activePicking === key
                      ? "Cancel"
                      : pickedCorners[key]
                        ? "Re-pick"
                        : "Pick"}
                  </button>
                  {pickedCorners[key] ? (
                    <button type="button" onClick={() => resetCorner(key)}>
                      Reset
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <p className="muted" style={{ fontSize: 12, margin: 0 }}>
            During point-pick mode, click exactly on the overlay image to
            capture both image pixel and map lat/lon for that point.
          </p>
        </aside>
      </div>
    </section>
  );
}
