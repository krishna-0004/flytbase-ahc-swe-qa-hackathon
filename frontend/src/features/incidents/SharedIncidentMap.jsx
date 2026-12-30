import { useEffect, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import { config } from '../../config';
import { evaluateTelemetryFreshness, formatAgeMs } from './freshness';
import { formatAge } from './shared';

const POSITION_PERIOD_MS = 500;

const REPORT_COLOR = {
  hazard: '#f87171',
  clear: '#4ade80',
  open: '#facc15',
};

const SHAPE_COLOR = {
  line: '#38bdf8',
  area: '#22c55e',
  boundary: '#f97316',
};

function createImageryProvider(kind) {
  if (kind === 'osm') {
    return new Cesium.UrlTemplateImageryProvider({
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      credit: '© OpenStreetMap contributors',
    });
  }
  return new Cesium.UrlTemplateImageryProvider({
    url: 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
    subdomains: ['0', '1', '2', '3'],
    credit: 'Google',
  });
}

function friendlyDroneName(deviceId) {
  const m = /^drone-(\d+)$/i.exec(deviceId ?? '');
  return m ? `Drone ${m[1]}` : deviceId;
}

function shapeCenter(coords) {
  if (!coords?.length) return null;
  const lat = coords.reduce((s, c) => s + Number(c.lat), 0) / coords.length;
  const lng = coords.reduce((s, c) => s + Number(c.lng), 0) / coords.length;
  return { lat, lng };
}

/**
 * Shared M2 incident map reusing Cesium with flat ellipsoid terrain.
 * Renders drones, point reports, participant locations, and versioned shapes (line/area/boundary).
 * Exposes read-only `window.__mapState()` built directly from live Cesium entities.
 */
export function SharedIncidentMap({
  incidentId,
  sessionToken,
  isOwner = false,
  dronePositions = {},
  reports = [],
  shapes = [],
  participantLocations = {},
  socketConnected = false,
  height = 240,
  onError,
}) {
  const containerRef = useRef(null);
  const viewerRef = useRef(null);
  const metaRef = useRef(new Map());
  const centeredRef = useRef(false);
  const drawModeRef = useRef(null);
  const [selected, setSelected] = useState(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const [drawMode, setDrawMode] = useState(null);
  const [drawPoints, setDrawPoints] = useState([]);
  const [drawLabel, setDrawLabel] = useState('');

  useEffect(() => {
    drawModeRef.current = drawMode;
  }, [drawMode]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  // Initialize Cesium Viewer once with flat terrain
  useEffect(() => {
    if (!containerRef.current) return undefined;
    const viewer = new Cesium.Viewer(containerRef.current, {
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      baseLayer: new Cesium.ImageryLayer(createImageryProvider(config.mapTiles)),
      animation: false,
      timeline: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      baseLayerPicker: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
    });
    viewerRef.current = viewer;

    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((movement) => {
      if (drawModeRef.current) {
        const cartesian = viewer.camera.pickEllipsoid(movement.position, viewer.scene.globe.ellipsoid);
        if (!cartesian) return;
        const geo = Cesium.Cartographic.fromCartesian(cartesian);
        const pt = {
          lat: Number(Cesium.Math.toDegrees(geo.latitude).toFixed(6)),
          lng: Number(Cesium.Math.toDegrees(geo.longitude).toFixed(6)),
        };
        setDrawPoints((prev) => [...prev, pt]);
        return;
      }
      const picked = viewer.scene.pick(movement.position);
      const id = picked?.id?.id;
      if (id && metaRef.current.has(id)) {
        setSelected(metaRef.current.get(id));
      } else {
        setSelected(null);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    // Read-only test hook built strictly from live Cesium entities (points + shapes)
    window.__mapState = () => {
      const now = Cesium.JulianDate.now();
      return viewer.entities.values
        .map((entity) => {
          const meta = metaRef.current.get(entity.id);
          if (!meta) return null;
          if (entity.polyline || entity.polygon) {
            const raw = entity.polyline
              ? entity.polyline.positions?.getValue(now)
              : entity.polygon.hierarchy?.getValue(now)?.positions;
            const pts = (raw ?? []).map((c) => {
              const g = Cesium.Cartographic.fromCartesian(c);
              return {
                lat: Number(Cesium.Math.toDegrees(g.latitude).toFixed(6)),
                lng: Number(Cesium.Math.toDegrees(g.longitude).toFixed(6)),
              };
            });
            const center = shapeCenter(pts);
            return {
              id: entity.id,
              type: meta.type,
              version: meta.version,
              lat: center?.lat ?? meta.lat,
              lng: center?.lng ?? meta.lng,
              points: pts,
            };
          }
          const cart = entity.position?.getValue(now);
          if (!cart) return null;
          const geo = Cesium.Cartographic.fromCartesian(cart);
          return {
            id: entity.id,
            type: meta.type,
            lat: Number(Cesium.Math.toDegrees(geo.latitude).toFixed(6)),
            lng: Number(Cesium.Math.toDegrees(geo.longitude).toFixed(6)),
          };
        })
        .filter(Boolean);
    };

    return () => {
      handler.destroy();
      if (window.__mapState) delete window.__mapState;
      viewer.destroy();
      viewerRef.current = null;
    };
  }, []);

  // Synchronize Cesium entities with drones, reports, shapes, and participant locations
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    const desiredIds = new Set();
    const nextMeta = new Map();
    let firstPos = null;

    const upsertPoint = (id, type, lat, lng, labelText, colorHex, meta, offsetY = -16) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      desiredIds.add(id);
      nextMeta.set(id, { id, type, lat, lng, ...meta });
      if (!firstPos) firstPos = { lat, lng };
      const position = Cesium.Cartesian3.fromDegrees(lng, lat, 0);
      const color = Cesium.Color.fromCssColorString(colorHex);
      const existing = viewer.entities.getById(id);
      if (existing) {
        existing.position = position;
        if (existing.label) {
          existing.label.text = labelText;
          existing.label.pixelOffset = new Cesium.Cartesian2(0, offsetY);
        }
        if (existing.point) existing.point.color = color;
      } else {
        viewer.entities.add({
          id,
          position,
          point: {
            pixelSize: 10,
            color,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 2,
          },
          label: {
            text: labelText,
            font: 'bold 12px sans-serif',
            fillColor: Cesium.Color.WHITE,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 4,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new Cesium.Cartesian2(0, offsetY),
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString('rgba(15, 23, 42, 0.78)'),
          },
        });
      }
    };

    const sortedDrones = Object.values(dronePositions).sort((a, b) =>
      String(a.deviceId).localeCompare(String(b.deviceId)),
    );
    sortedDrones.forEach((d, idx) => {
      const p = d?.payload?.position;
      if (!p) return;
      const fresh = evaluateTelemetryFreshness({
        socketConnected,
        lastAt: d.receivedAt ?? null,
        periodMs: POSITION_PERIOD_MS,
        nowMs,
      });
      const displayName = friendlyDroneName(d.deviceId);
      // Alternate label offsets vertically so neighboring drone labels never overlap.
      const offsetY = idx % 2 === 0 ? -22 : 24;
      upsertPoint(
        `drone:${d.deviceId}`,
        'drone',
        p.latitude,
        p.longitude,
        `${displayName}`,
        '#38bdf8',
        { label: displayName, state: fresh.state, ageMs: fresh.ageMs },
        offsetY,
      );
    });

    for (const r of reports) {
      upsertPoint(
        `report:${r.id}`,
        'report',
        Number(r.latitude),
        Number(r.longitude),
        r.label,
        REPORT_COLOR[r.status] ?? '#facc15',
        { label: `${r.label} (${r.status})`, createdAt: r.createdAt },
      );
    }

    for (const loc of Object.values(participantLocations)) {
      const fresh = evaluateTelemetryFreshness({
        socketConnected,
        lastAt: loc.capturedAt ? Date.parse(loc.capturedAt) : null,
        periodMs: 30_000,
        nowMs,
      });
      upsertPoint(
        `participant:${loc.participantId}`,
        'participant',
        Number(loc.latitude),
        Number(loc.longitude),
        `${loc.displayName ?? 'Participant'} (${fresh.state})`,
        '#a78bfa',
        { label: loc.displayName ?? 'Participant', capturedAt: loc.capturedAt, state: fresh.state, ageMs: fresh.ageMs },
      );
    }

    for (const s of shapes) {
      const coords = Array.isArray(s.coordinates) ? s.coordinates : [];
      if (coords.length < 2) continue;
      const id = `shape:${s.id}`;
      const center = shapeCenter(coords);
      const colorHex = SHAPE_COLOR[s.kind] ?? '#38bdf8';
      const color = Cesium.Color.fromCssColorString(colorHex);
      const flat = coords.flatMap((c) => [Number(c.lng), Number(c.lat)]);
      const positions = Cesium.Cartesian3.fromDegreesArray(flat);
      desiredIds.add(id);
      nextMeta.set(id, {
        id,
        type: s.kind,
        version: s.version,
        label: `${s.label} (v${s.version})`,
        lat: center?.lat ?? 0,
        lng: center?.lng ?? 0,
        updatedAt: s.updatedAt,
      });
      if (!firstPos && center) firstPos = center;

      const existing = viewer.entities.getById(id);
      if (existing) viewer.entities.remove(existing);
      if (s.kind === 'line') {
        viewer.entities.add({
          id,
          polyline: { positions, width: 3, material: color },
        });
      } else {
        viewer.entities.add({
          id,
          polygon: {
            hierarchy: positions,
            material: color.withAlpha(0.28),
            outline: true,
            outlineColor: color,
          },
        });
      }
    }

    for (const entity of [...viewer.entities.values]) {
      if (!desiredIds.has(entity.id)) {
        viewer.entities.remove(entity);
      }
    }

    metaRef.current = nextMeta;

    if (!centeredRef.current && firstPos) {
      centeredRef.current = true;
      viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(firstPos.lng, firstPos.lat, 1200),
      });
    }
  }, [dronePositions, reports, shapes, participantLocations, socketConnected, nowMs]);

  async function handleFinishDraw() {
    if (!incidentId || !sessionToken || !drawMode) return;
    const minPts = drawMode === 'line' ? 2 : 3;
    if (drawPoints.length < minPts) {
      onError?.(`Tap at least ${minPts} points on the map.`);
      return;
    }
    const label = drawLabel.trim() || `${drawMode} ${shapes.length + 1}`;
    onError?.('');
    try {
      const res = await fetch(`${config.apiUrl}/api/incidents/${incidentId}/shapes`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ kind: drawMode, label, coordinates: drawPoints }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `shape failed (${res.status})`);
      setDrawMode(null);
      setDrawPoints([]);
      setDrawLabel('');
    } catch (err) {
      onError?.(err.message);
    }
  }

  function handleFitAll() {
    const viewer = viewerRef.current;
    if (!viewer || viewer.entities.values.length === 0) return;
    void viewer.zoomTo(viewer.entities);
  }

  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ position: 'relative' }}>
        <div
          ref={containerRef}
          style={{
            width: '100%',
            height,
            borderRadius: 10,
            overflow: 'hidden',
            background: '#020617',
          }}
        />
        <button
          type="button"
          className="inc-focus"
          onClick={handleFitAll}
          style={{
            position: 'absolute',
            top: 8,
            right: 8,
            minHeight: 44,
            padding: '0 12px',
            borderRadius: 8,
            border: '1px solid #334155',
            background: 'rgba(15, 23, 42, 0.9)',
            color: '#f8fafc',
            fontWeight: 600,
            fontSize: 13,
            cursor: 'pointer',
          }}
        >
          Fit all
        </button>
      </div>
      <div
        aria-label="Map legend"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 10,
          marginTop: 6,
          fontSize: 11,
          color: '#cbd5e1',
        }}
      >
        <span>● <span style={{ color: '#38bdf8' }}>Drone</span></span>
        <span>● <span style={{ color: '#facc15' }}>Report</span></span>
        <span>● <span style={{ color: '#a78bfa' }}>Participant</span></span>
        <span>▬ <span style={{ color: '#f97316' }}>Boundary</span></span>
      </div>
      {incidentId && sessionToken && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          {!drawMode ? (
            <>
              <button type="button" onClick={() => { setDrawMode('line'); setDrawPoints([]); }} style={miniBtn}>
                Draw Line
              </button>
              <button type="button" onClick={() => { setDrawMode('area'); setDrawPoints([]); }} style={miniBtn}>
                Draw Area
              </button>
              {isOwner && (
                <button type="button" onClick={() => { setDrawMode('boundary'); setDrawPoints([]); }} style={{ ...miniBtn, background: '#c2410c' }}>
                  Set Boundary
                </button>
              )}
            </>
          ) : (
            <>
              <input
                value={drawLabel}
                onChange={(e) => setDrawLabel(e.target.value)}
                placeholder={`${drawMode} label (${drawPoints.length} pts)`}
                style={{ flex: 1, minWidth: 110, padding: '4px 8px', borderRadius: 6, border: '1px solid #334155', background: '#0f172a', color: '#f8fafc', fontSize: 12 }}
              />
              <button type="button" onClick={() => setDrawPoints((p) => p.slice(0, -1))} style={miniBtn}>
                Undo
              </button>
              <button type="button" onClick={handleFinishDraw} style={{ ...miniBtn, background: '#16a34a' }}>
                Finish
              </button>
              <button type="button" onClick={() => { setDrawMode(null); setDrawPoints([]); }} style={{ ...miniBtn, background: '#475569' }}>
                Cancel
              </button>
            </>
          )}
        </div>
      )}
      {selected && (
        <div
          style={{
            marginTop: 6,
            background: '#0f172a',
            border: '1px solid #334155',
            borderRadius: 8,
            padding: '8px 10px',
            fontSize: 12,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <div>
            <strong>{selected.label}</strong>
            <div style={{ color: '#94a3b8' }}>
              {selected.lat.toFixed(5)}, {selected.lng.toFixed(5)}
              {selected.type === 'drone' && ` · ${selected.state} · ${formatAgeMs(selected.ageMs)}`}
              {selected.type === 'report' && selected.createdAt && ` · ${formatAge(selected.createdAt, nowMs)}`}
              {selected.type === 'participant' && selected.capturedAt && ` · ${formatAge(selected.capturedAt, nowMs)}`}
              {selected.updatedAt && ` · ${formatAge(selected.updatedAt, nowMs)}`}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSelected(null)}
            style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: 14 }}
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

const miniBtn = {
  background: '#1e3a8a',
  color: '#fff',
  border: 'none',
  borderRadius: 6,
  padding: '4px 8px',
  fontSize: 11,
  fontWeight: 600,
  cursor: 'pointer',
};
