import type { Polygon } from "../types";

type Props = {
  polygons: Polygon[];
  selectedPolygonId: number | null;
  selectedPolygonIds: number[];
  onToggle: (polygonId: number) => void;
  onSelect: (polygonId: number, additive: boolean) => void;
  onMergeSelected: () => void;
};

export function PolygonList({
  polygons,
  selectedPolygonId,
  selectedPolygonIds,
  onToggle,
  onSelect,
  onMergeSelected,
}: Props) {
  return (
    <section className="panel list-panel">
      <div className="list-header">
        <h2>Detected polygons ({polygons.length})</h2>
        <p className="shortcut-hint">
          Shortcuts: X toggle selected polygon, Esc clear selection.
        </p>
      </div>
      <div className="button-group">
        <button
          type="button"
          onClick={onMergeSelected}
          disabled={selectedPolygonIds.length < 2}
        >
          Merge selected ({selectedPolygonIds.length})
        </button>
      </div>

      {polygons.length === 0 ? (
        <p className="muted">No polygons detected yet.</p>
      ) : (
        <ul>
          {polygons.map((polygon) => (
            <li
              key={polygon.id}
              className={
                selectedPolygonIds.includes(polygon.id) ? "selected-item" : ""
              }
            >
              <label>
                <input
                  type="checkbox"
                  checked={polygon.enabled}
                  onChange={() => onToggle(polygon.id)}
                />
                <span>
                  Polygon #{polygon.id} - {polygon.points.length} vertices -
                  area {Math.round(polygon.area)} px
                </span>
              </label>
              <button
                type="button"
                onClick={(event) =>
                  onSelect(
                    polygon.id,
                    event.shiftKey || event.metaKey || event.ctrlKey,
                  )
                }
              >
                {selectedPolygonId === polygon.id
                  ? "Primary"
                  : selectedPolygonIds.includes(polygon.id)
                    ? "In merge set"
                    : "Select"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
