import type { Polygon } from '../types'

type Props = {
  polygons: Polygon[]
  selectedPolygonId: number | null
  onToggle: (polygonId: number) => void
  onSelect: (polygonId: number) => void
}

export function PolygonList({ polygons, selectedPolygonId, onToggle, onSelect }: Props) {
  return (
    <section className="panel list-panel">
      <div className="list-header">
        <h2>Detected polygons</h2>
        <p className="shortcut-hint">Shortcuts: X toggle selected polygon, Esc clear selection.</p>
      </div>

      {polygons.length === 0 ? (
        <p className="muted">No polygons detected yet.</p>
      ) : (
        <ul>
          {polygons.map((polygon) => (
            <li key={polygon.id} className={selectedPolygonId === polygon.id ? 'selected-item' : ''}>
              <label>
                <input type="checkbox" checked={polygon.enabled} onChange={() => onToggle(polygon.id)} />
                <span>
                  Polygon #{polygon.id} - {polygon.points.length} vertices - area {Math.round(polygon.area)} px
                </span>
              </label>
              <button type="button" onClick={() => onSelect(polygon.id)}>
                {selectedPolygonId === polygon.id ? 'Selected' : 'Select'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
