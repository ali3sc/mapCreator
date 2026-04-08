import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import MapboxDraw from "@mapbox/mapbox-gl-draw";
import type { GeoJsonFeatureCollection } from "../types";
import "maplibre-gl/dist/maplibre-gl.css";
import "@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css";

type Props = {
  geoJson: GeoJsonFeatureCollection;
  onChange: (next: GeoJsonFeatureCollection) => void;
  onClose: () => void;
};

const patchDrawForMapLibre = () => {
  const classes = (MapboxDraw as unknown as { constants?: { classes?: Record<string, string> } }).constants?.classes;
  if (!classes) {
    return;
  }
  classes.CANVAS = "maplibregl-canvas";
  classes.CONTROL_BASE = "maplibregl-ctrl";
  classes.CONTROL_PREFIX = "maplibregl-ctrl-";
  classes.CONTROL_GROUP = "maplibregl-ctrl-group";
  classes.ATTRIBUTION = "maplibregl-ctrl-attrib";
};

const translateCollection = (
  source: GeoJsonFeatureCollection,
  deltaLon: number,
  deltaLat: number,
): GeoJsonFeatureCollection => ({
  ...source,
  features: source.features.map((feature) =>
    feature.geometry.type === "Polygon"
      ? {
          ...feature,
          geometry: {
            type: "Polygon",
            coordinates: feature.geometry.coordinates.map((ring) =>
              ring.map(([lon, lat]) => [lon + deltaLon, lat + deltaLat]),
            ),
          },
        }
      : {
          ...feature,
          geometry: {
            type: "Point",
            coordinates: [
              feature.geometry.coordinates[0] + deltaLon,
              feature.geometry.coordinates[1] + deltaLat,
            ],
          },
        },
  ),
});

const rotateCollection = (
  source: GeoJsonFeatureCollection,
  angleDegrees: number,
): GeoJsonFeatureCollection => {
  if (Math.abs(angleDegrees) < 1e-10) {
    return source;
  }

  const allPoints = source.features.flatMap((feature) =>
    feature.geometry.type === "Polygon"
      ? feature.geometry.coordinates.flatMap((ring) => ring)
      : [[feature.geometry.coordinates[0], feature.geometry.coordinates[1]]],
  );
  if (allPoints.length === 0) {
    return source;
  }

  const [sumLon, sumLat] = allPoints.reduce(
    ([accLon, accLat], [lon, lat]) => [accLon + lon, accLat + lat],
    [0, 0],
  );
  const centerLon = sumLon / allPoints.length;
  const centerLat = sumLat / allPoints.length;
  const radians = (angleDegrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);

  return {
    ...source,
    features: source.features.map((feature) => {
      if (feature.geometry.type === "Polygon") {
        return {
          ...feature,
          geometry: {
            type: "Polygon" as const,
            coordinates: feature.geometry.coordinates.map((ring) =>
              ring.map(([lon, lat]) => {
                const dx = lon - centerLon;
                const dy = lat - centerLat;
                return [
                  centerLon + dx * cos - dy * sin,
                  centerLat + dx * sin + dy * cos,
                ];
              }),
            ),
          },
        };
      }
      const lon = feature.geometry.coordinates[0];
      const lat = feature.geometry.coordinates[1];
      const dx = lon - centerLon;
      const dy = lat - centerLat;
      return {
        ...feature,
        geometry: {
          type: "Point" as const,
          coordinates: [
            centerLon + dx * cos - dy * sin,
            centerLat + dx * sin + dy * cos,
          ],
        },
      };
    }),
  };
};

const fitToGeoJson = (
  map: maplibregl.Map,
  collection: GeoJsonFeatureCollection,
) => {
  const positions = collection.features.flatMap((feature) =>
    feature.geometry.type === "Polygon"
      ? feature.geometry.coordinates.flatMap((ring) => ring)
      : [[feature.geometry.coordinates[0], feature.geometry.coordinates[1]]],
  );
  if (positions.length === 0) {
    return;
  }
  const [firstLon, firstLat] = positions[0];
  const bounds = new maplibregl.LngLatBounds([firstLon, firstLat], [
    firstLon,
    firstLat,
  ]);
  for (const [lon, lat] of positions) {
    bounds.extend([lon, lat]);
  }
  map.fitBounds(bounds, {
    padding: 40,
    duration: 500,
    maxZoom: 20,
  });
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
  layers: [
    {
      id: "osm-basemap",
      type: "raster",
      source: "osm",
    },
  ],
} as const;

export function GeoJsonMapEditor({ geoJson, onChange, onClose }: Props) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const drawRef = useRef<MapboxDraw | null>(null);
  const draggingLngLatRef = useRef<maplibregl.LngLat | null>(null);
  const moveAllModeRef = useRef(false);
  const geoJsonRef = useRef(geoJson);
  const [moveAllMode, setMoveAllMode] = useState(false);
  const [rotateDegrees, setRotateDegrees] = useState(0);
  const [selectedFeatureId, setSelectedFeatureId] = useState<string | null>(null);

  geoJsonRef.current = geoJson;
  moveAllModeRef.current = moveAllMode;

  useEffect(() => {
    patchDrawForMapLibre();
    if (!mapContainerRef.current || mapRef.current) {
      return;
    }

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: OSM_RASTER_STYLE as unknown as maplibregl.StyleSpecification,
      center: [0, 0],
      zoom: 2,
    });
    const draw = new MapboxDraw({
      displayControlsDefault: false,
      controls: {
        polygon: true,
        trash: true,
      },
      defaultMode: "simple_select",
      styles: [
        {
          id: "gl-draw-polygon-fill-inactive",
          type: "fill",
          filter: [
            "all",
            ["==", "active", "false"],
            ["==", "$type", "Polygon"],
            ["!=", "mode", "static"],
          ],
          paint: {
            "fill-color": ["coalesce", ["get", "fill"], "#3b82f6"],
            "fill-opacity": ["coalesce", ["get", "fill-opacity"], 0.35],
          },
        },
        {
          id: "gl-draw-polygon-fill-active",
          type: "fill",
          filter: [
            "all",
            ["==", "active", "true"],
            ["==", "$type", "Polygon"],
          ],
          paint: {
            "fill-color": "#f59e0b",
            "fill-opacity": 0.25,
          },
        },
        {
          id: "gl-draw-polygon-stroke-inactive",
          type: "line",
          filter: [
            "all",
            ["==", "active", "false"],
            ["==", "$type", "Polygon"],
            ["!=", "mode", "static"],
          ],
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
          paint: {
            "line-color": ["coalesce", ["get", "fill"], "#2563eb"],
            "line-width": 2,
          },
        },
        {
          id: "gl-draw-polygon-stroke-active",
          type: "line",
          filter: [
            "all",
            ["==", "active", "true"],
            ["==", "$type", "Polygon"],
          ],
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
          paint: {
            "line-color": "#f59e0b",
            "line-width": 3,
          },
        },
        {
          id: "gl-draw-polygon-midpoint",
          type: "circle",
          filter: [
            "all",
            ["==", "$type", "Point"],
            ["==", "meta", "midpoint"],
          ],
          paint: {
            "circle-radius": 4,
            "circle-color": "#ffffff",
          },
        },
        {
          id: "gl-draw-point-inactive",
          type: "circle",
          filter: [
            "all",
            ["==", "$type", "Point"],
            ["==", "active", "false"],
            ["!=", "meta", "midpoint"],
            ["!=", "meta", "vertex"],
          ],
          paint: {
            "circle-radius": 7,
            "circle-color": "#ef4444",
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 1.5,
          },
        },
        {
          id: "gl-draw-point-active",
          type: "circle",
          filter: [
            "all",
            ["==", "$type", "Point"],
            ["==", "active", "true"],
            ["!=", "meta", "midpoint"],
            ["!=", "meta", "vertex"],
          ],
          paint: {
            "circle-radius": 8,
            "circle-color": "#f59e0b",
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 2,
          },
        },
        {
          id: "gl-draw-polygon-and-line-vertex-stroke-inactive",
          type: "circle",
          filter: [
            "all",
            ["==", "$type", "Point"],
            ["==", "meta", "vertex"],
            ["!=", "mode", "static"],
          ],
          paint: {
            "circle-radius": 6,
            "circle-color": "#ffffff",
          },
        },
        {
          id: "gl-draw-polygon-and-line-vertex-inactive",
          type: "circle",
          filter: [
            "all",
            ["==", "$type", "Point"],
            ["==", "meta", "vertex"],
            ["!=", "mode", "static"],
          ],
          paint: {
            "circle-radius": 4,
            "circle-color": "#111827",
          },
        },
      ],
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");
    map.addControl(draw as unknown as maplibregl.IControl, "top-left");

    const syncFromDraw = () => {
      const next = draw.getAll() as unknown as GeoJsonFeatureCollection;
      onChange(next);
    };

    map.on("load", () => {
      draw.set(geoJsonRef.current as any);
      fitToGeoJson(map, geoJsonRef.current);
    });
    map.on("draw.create", syncFromDraw);
    map.on("draw.update", syncFromDraw);
    map.on("draw.delete", syncFromDraw);
    map.on("draw.selectionchange", (event: { features?: Array<{ id?: string | number }> }) => {
      const id = event.features?.[0]?.id;
      setSelectedFeatureId(typeof id === "undefined" ? null : String(id));
    });

    const finishDrag = () => {
      draggingLngLatRef.current = null;
      map.dragPan.enable();
    };

    map.on("mousedown", (event) => {
      if (!moveAllModeRef.current) {
        return;
      }
      draggingLngLatRef.current = event.lngLat;
      map.dragPan.disable();
    });
    map.on("mousemove", (event) => {
      if (!moveAllModeRef.current || !draggingLngLatRef.current) {
        return;
      }
      const deltaLon = event.lngLat.lng - draggingLngLatRef.current.lng;
      const deltaLat = event.lngLat.lat - draggingLngLatRef.current.lat;
      if (Math.abs(deltaLon) < 1e-12 && Math.abs(deltaLat) < 1e-12) {
        return;
      }
      const translated = translateCollection(geoJsonRef.current, deltaLon, deltaLat);
      draw.set(translated as any);
      onChange(translated);
      draggingLngLatRef.current = event.lngLat;
    });
    map.on("mouseup", finishDrag);
    map.on("mouseleave", finishDrag);

    mapRef.current = map;
    drawRef.current = draw;

    return () => {
      map.remove();
      mapRef.current = null;
      drawRef.current = null;
    };
  }, [onChange]);

  useEffect(() => {
    if (!drawRef.current) {
      return;
    }
    drawRef.current.set(geoJson as any);
  }, [geoJson]);

  const selectedFeature = useMemo(
    () =>
      geoJson.features.find(
        (feature) =>
          typeof feature.id !== "undefined" && String(feature.id) === selectedFeatureId,
      ) ?? null,
    [geoJson, selectedFeatureId],
  );

  const updateSelectedProperty = (key: string, value: string) => {
    if (!selectedFeatureId) {
      return;
    }
    const next: GeoJsonFeatureCollection = {
      ...geoJson,
      features: geoJson.features.map((feature) => {
        if (String(feature.id) !== selectedFeatureId) {
          return feature;
        }
        return {
          ...feature,
          properties: {
            ...feature.properties,
            [key]: value,
          },
        };
      }),
    };
    drawRef.current?.set(next as any);
    onChange(next);
  };

  const applyRotateAll = () => {
    if (Math.abs(rotateDegrees) < 1e-10) {
      return;
    }
    const rotated = rotateCollection(geoJsonRef.current, rotateDegrees);
    drawRef.current?.set(rotated as any);
    onChange(rotated);
    setRotateDegrees(0);
  };

  const downloadGeoJson = () => {
    const blob = new Blob([JSON.stringify(geoJson, null, 2)], {
      type: "application/geo+json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "edited-polygons.geojson";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="panel map-editor-panel">
      <div className="map-editor-toolbar">
        <h2>Map Editor</h2>
        <div className="button-group">
          <button type="button" onClick={() => setMoveAllMode((previous) => !previous)} className={moveAllMode ? "active" : ""}>
            {moveAllMode ? "Move-all mode on" : "Move all polygons"}
          </button>
          <div className="rotate-controls">
            <input
              type="number"
              step={0.5}
              value={rotateDegrees}
              onChange={(event) => setRotateDegrees(Number(event.target.value) || 0)}
            />
            <button type="button" onClick={applyRotateAll}>
              Rotate all
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              if (mapRef.current) {
                fitToGeoJson(mapRef.current, geoJson);
              }
            }}
          >
            Recenter
          </button>
          <button type="button" onClick={downloadGeoJson}>
            Download edited GeoJSON
          </button>
          <button type="button" onClick={onClose}>
            Close editor
          </button>
        </div>
      </div>

      <div className="map-editor-layout">
        <div ref={mapContainerRef} className="map-canvas" />
        <aside className="map-sidepanel">
          <h3>Feature info</h3>
          {!selectedFeature ? (
            <p className="muted">Select a polygon to edit properties.</p>
          ) : (
            <div className="fields-grid">
              <label>
                <span>Name</span>
                <input
                  type="text"
                  value={String(selectedFeature.properties.name ?? "")}
                  onChange={(event) => updateSelectedProperty("name", event.target.value)}
                />
              </label>
              <label>
                <span>Notes</span>
                <input
                  type="text"
                  value={String(selectedFeature.properties.notes ?? "")}
                  onChange={(event) => updateSelectedProperty("notes", event.target.value)}
                />
              </label>
            </div>
          )}
          <p className="muted">
            Draw tools are in the map controls. Enable move-all mode to drag every polygon together in one move.
          </p>
        </aside>
      </div>
    </section>
  );
}
