import type { ChangeEvent } from "react";
import type {
  CornerKey,
  DetectionMode,
  DetectionSettings,
  GeoCorners,
} from "../types";

type Props = {
  imageLoaded: boolean;
  rotationDegrees: number;
  rotationInput: number;
  activeCornerPick: CornerKey | null;
  geoCorners: GeoCorners;
  settings: DetectionSettings;
  isDetecting: boolean;
  canExport: boolean;
  canOpenEditor: boolean;
  cvReady: boolean;
  status: string;
  onImageUpload: (event: ChangeEvent<HTMLInputElement>) => void;
  onRotationInputChange: (value: number) => void;
  onApplyRotation: () => void;
  onCornerPick: (corner: CornerKey) => void;
  onGeoChange: (corner: CornerKey, field: "lat" | "lon", value: string) => void;
  onSettingsChange: <K extends keyof DetectionSettings>(
    key: K,
    value: DetectionSettings[K],
  ) => void;
  onDetect: () => void;
  onExport: () => void;
  onOpenEditor: () => void;
};

export function SettingsPanel({
  imageLoaded,
  rotationDegrees,
  rotationInput,
  activeCornerPick,
  geoCorners,
  settings,
  isDetecting,
  canExport,
  canOpenEditor,
  cvReady,
  status,
  onImageUpload,
  onRotationInputChange,
  onApplyRotation,
  onCornerPick,
  onGeoChange,
  onSettingsChange,
  onDetect,
  onExport,
  onOpenEditor,
}: Props) {
  return (
    <section className="panel settings-panel">
      <h1>Floorplan to GeoJSON</h1>
      <p className="panel-subtitle">
        Upload floorplan, georeference four corners, detect regions, then
        export.
      </p>

      <div className="panel-block">
        <label className="input-group file-input">
          <span>Floorplan image</span>
          <input type="file" accept="image/*,.svg" onChange={onImageUpload} />
        </label>
        <label className="input-group">
          <span>Rotate image (degrees)</span>
          <input
            type="range"
            min={-180}
            max={180}
            step={0.5}
            value={rotationInput}
            onChange={(event) =>
              onRotationInputChange(Number(event.target.value))
            }
            disabled={!imageLoaded}
          />
        </label>
        <div className="button-group">
          <input
            type="number"
            min={-180}
            max={180}
            step={0.5}
            value={rotationInput}
            onChange={(event) =>
              onRotationInputChange(Number(event.target.value))
            }
            disabled={!imageLoaded}
          />
          <button
            type="button"
            onClick={onApplyRotation}
            disabled={!imageLoaded}
          >
            Apply Rotation
          </button>
        </div>
        <p className="muted">Current orientation: {rotationDegrees}°</p>
        <div className="button-group">
          <button
            type="button"
            className={activeCornerPick === "topLeft" ? "active" : ""}
            onClick={() => onCornerPick("topLeft")}
            disabled={!imageLoaded}
          >
            Pick top-left pixel
          </button>
          <button
            type="button"
            className={activeCornerPick === "topRight" ? "active" : ""}
            onClick={() => onCornerPick("topRight")}
            disabled={!imageLoaded}
          >
            Pick top-right pixel
          </button>
          <button
            type="button"
            className={activeCornerPick === "bottomLeft" ? "active" : ""}
            onClick={() => onCornerPick("bottomLeft")}
            disabled={!imageLoaded}
          >
            Pick bottom-left pixel
          </button>
          <button
            type="button"
            className={activeCornerPick === "bottomRight" ? "active" : ""}
            onClick={() => onCornerPick("bottomRight")}
            disabled={!imageLoaded}
          >
            Pick bottom-right pixel
          </button>
        </div>
      </div>

      <div className="panel-block">
        <h2>Geo corners</h2>
        <div className="fields-grid">
          <label>
            <span>Top-left lat</span>
            <input
              type="number"
              value={geoCorners.topLeft.lat}
              onChange={(event) =>
                onGeoChange("topLeft", "lat", event.target.value)
              }
            />
          </label>
          <label>
            <span>Top-left lon</span>
            <input
              type="number"
              value={geoCorners.topLeft.lon}
              onChange={(event) =>
                onGeoChange("topLeft", "lon", event.target.value)
              }
            />
          </label>
          <label>
            <span>Top-right lat</span>
            <input
              type="number"
              value={geoCorners.topRight.lat}
              onChange={(event) =>
                onGeoChange("topRight", "lat", event.target.value)
              }
            />
          </label>
          <label>
            <span>Top-right lon</span>
            <input
              type="number"
              value={geoCorners.topRight.lon}
              onChange={(event) =>
                onGeoChange("topRight", "lon", event.target.value)
              }
            />
          </label>
          <label>
            <span>Bottom-left lat</span>
            <input
              type="number"
              value={geoCorners.bottomLeft.lat}
              onChange={(event) =>
                onGeoChange("bottomLeft", "lat", event.target.value)
              }
            />
          </label>
          <label>
            <span>Bottom-left lon</span>
            <input
              type="number"
              value={geoCorners.bottomLeft.lon}
              onChange={(event) =>
                onGeoChange("bottomLeft", "lon", event.target.value)
              }
            />
          </label>
          <label>
            <span>Bottom-right lat</span>
            <input
              type="number"
              value={geoCorners.bottomRight.lat}
              onChange={(event) =>
                onGeoChange("bottomRight", "lat", event.target.value)
              }
            />
          </label>
          <label>
            <span>Bottom-right lon</span>
            <input
              type="number"
              value={geoCorners.bottomRight.lon}
              onChange={(event) =>
                onGeoChange("bottomRight", "lon", event.target.value)
              }
            />
          </label>
        </div>
      </div>

      <div className="panel-block">
        <h2>Detection</h2>
        <div className="fields-grid">
          <label>
            <span>Min area</span>
            <input
              type="number"
              min={1}
              value={settings.minArea}
              onChange={(event) =>
                onSettingsChange(
                  "minArea",
                  Math.max(1, Number(event.target.value) || 1),
                )
              }
            />
          </label>
          <label>
            <span>Canny low</span>
            <input
              type="number"
              min={1}
              value={settings.cannyLow}
              onChange={(event) =>
                onSettingsChange(
                  "cannyLow",
                  Math.max(1, Number(event.target.value) || 1),
                )
              }
            />
          </label>
          <label>
            <span>Canny high</span>
            <input
              type="number"
              min={1}
              value={settings.cannyHigh}
              onChange={(event) =>
                onSettingsChange(
                  "cannyHigh",
                  Math.max(1, Number(event.target.value) || 1),
                )
              }
            />
          </label>
          <label>
            <span>Detection mode</span>
            <select
              value={settings.detectionMode}
              onChange={(event) =>
                onSettingsChange(
                  "detectionMode",
                  event.target.value as DetectionMode,
                )
              }
            >
              <option value="color">Color only</option>
              <option value="edge">Edge only</option>
            </select>
          </label>
          <label>
            <span>Min color saturation</span>
            <input
              type="number"
              min={0}
              max={255}
              value={settings.minSaturation}
              onChange={(event) =>
                onSettingsChange(
                  "minSaturation",
                  Math.min(Math.max(Number(event.target.value) || 0, 0), 255),
                )
              }
            />
          </label>
          <label>
            <span>Min background diff</span>
            <input
              type="number"
              min={0}
              max={255}
              value={settings.minBackgroundDiff}
              onChange={(event) =>
                onSettingsChange(
                  "minBackgroundDiff",
                  Math.min(Math.max(Number(event.target.value) || 0, 0), 255),
                )
              }
            />
          </label>
          <label>
            <span>Min fill ratio</span>
            <input
              type="number"
              min={0}
              max={1}
              step={0.01}
              value={settings.minExtent}
              onChange={(event) =>
                onSettingsChange(
                  "minExtent",
                  Math.min(Math.max(Number(event.target.value) || 0, 0), 1),
                )
              }
            />
          </label>
          <label>
            <span>Max complexity</span>
            <input
              type="number"
              min={1}
              step={0.1}
              value={settings.maxComplexity}
              onChange={(event) =>
                onSettingsChange(
                  "maxComplexity",
                  Math.max(1, Number(event.target.value) || 1),
                )
              }
            />
          </label>
          <label>
            <span>Text dent concavity max</span>
            <input
              type="number"
              min={0}
              max={0.5}
              step={0.01}
              value={settings.textDentConcavityMax}
              onChange={(event) =>
                onSettingsChange(
                  "textDentConcavityMax",
                  Math.min(Math.max(Number(event.target.value) || 0, 0), 0.5),
                )
              }
            />
          </label>
          <label>
            <span>Text notch close iterations</span>
            <input
              type="number"
              min={0}
              max={5}
              step={1}
              value={settings.textNotchCloseIterations}
              onChange={(event) =>
                onSettingsChange(
                  "textNotchCloseIterations",
                  Math.min(
                    Math.max(Math.round(Number(event.target.value) || 0), 0),
                    5,
                  ),
                )
              }
            />
          </label>
          <label>
            <span>Text hole fill min area</span>
            <input
              type="number"
              min={0}
              step={10}
              value={settings.textHoleFillMinArea}
              onChange={(event) =>
                onSettingsChange(
                  "textHoleFillMinArea",
                  Math.max(0, Math.round(Number(event.target.value) || 0)),
                )
              }
            />
          </label>
          <label>
            <span>Text hole fill area multiplier</span>
            <input
              type="number"
              min={0}
              max={10}
              step={0.1}
              value={settings.textHoleFillAreaMultiplier}
              onChange={(event) =>
                onSettingsChange(
                  "textHoleFillAreaMultiplier",
                  Math.min(Math.max(Number(event.target.value) || 0, 0), 10),
                )
              }
            />
          </label>
        </div>

        <div className="button-group">
          <button
            type="button"
            onClick={onDetect}
            disabled={!imageLoaded || isDetecting || !cvReady}
          >
            {isDetecting ? "Detecting..." : "Detect polygons"}
          </button>
          <button type="button" onClick={onExport} disabled={!canExport}>
            Export GeoJSON
          </button>
          <button
            type="button"
            onClick={onOpenEditor}
            disabled={!canOpenEditor}
          >
            Open Map Editor
          </button>
        </div>
      </div>

      <p className="status">{status}</p>
    </section>
  );
}
