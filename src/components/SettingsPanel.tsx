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
  onGeoReferenceFloorPlan: () => void;
};

export function SettingsPanel({
  imageLoaded,
  settings,
  isDetecting,
  canExport,
  canOpenEditor,
  cvReady,
  status,
  onImageUpload,
  onSettingsChange,
  onDetect,
  onExport,
  onOpenEditor,
  onGeoReferenceFloorPlan,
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
      </div>

      <div className="button-group">
        <button
          type="button"
          onClick={onGeoReferenceFloorPlan}
          disabled={!imageLoaded}
        >
          Geo-reference floorplan
        </button>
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
