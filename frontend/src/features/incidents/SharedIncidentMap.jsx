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

/**
 * Shared M2 incident map reusing Cesium with flat ellipsoid terrain.
 * Renders drones (from `/incidents` relay), point reports, and participants sharing location.
 * Exposes read-only `window.__mapState()` built directly from live Cesium entities.
 */
export function SharedIncidentMap({
  dronePositions = {},
  reports = [],
  participantLocations = {},
  socketConnected = false,
  height = 240,
}) {
  const containerRef = useRef(null);
  const viewerRef = useRef(null);
  const metaRef = useRef(new Map());
  const centeredRef = useRef(false);
  const [selected, setSelected] = useState(null);
  const [nowMs, setNowMs] = useState(Date.now());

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
      const picked = viewer.scene.pick(movement.position);
      const id = picked?.id?.id;
      if (id && metaRef.current.has(id)) {
        setSelected(metaRef.current.get(id));
      } else {
        setSelected(null);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    // Read-only test hook built strictly from live Cesium entities
    window.__mapState = () => {
      const now = Cesium.JulianDate.now();
      return viewer.entities.values
        .map((entity) => {
          const cart = entity.position?.getValue(now);
          if (!cart) return null;
          const geo = Cesium.Cartographic.fromCartesian(cart);
          const meta = metaRef.current.get(entity.id);
          return {
            id: entity.id,
            type: meta?.type ?? 'unknown',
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

  // Synchronize Cesium entities with drones, reports, and participant locations
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    const desiredIds = new Set();
    const nextMeta = new Map();
    let firstPos = null;

    const upsertEntity = (id, type, lat, lng, labelText, colorHex, meta) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      desiredIds.add(id);
      nextMeta.set(id, { id, type, lat, lng, ...meta });
      if (!firstPos) firstPos = { lat, lng };
      const position = Cesium.Cartesian3.fromDegrees(lng, lat, 0);
      const color = Cesium.Color.fromCssColorString(colorHex);
      const existing = viewer.entities.getById(id);
      if (existing) {
        existing.position = position;
        if (existing.label) existing.label.text = labelText;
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
            font: '12px sans-serif',
            fillColor: Cesium.Color.WHITE,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 3,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new Cesium.Cartesian2(0, -16),
          },
        });
      }
    };

    for (const d of Object.values(dronePositions)) {
      const p = d?.payload?.position;
      if (!p) continue;
      const fresh = evaluateTelemetryFreshness({
        socketConnected,
        lastAt: d.receivedAt ?? null,
        periodMs: POSITION_PERIOD_MS,
        nowMs,
      });
      upsertEntity(
        `drone:${d.deviceId}`,
        'drone',
        p.latitude,
        p.longitude,
        `${d.deviceId} (${fresh.state})`,
        '#38bdf8',
        { label: d.deviceId, state: fresh.state, ageMs: fresh.ageMs },
      );
    }

    for (const r of reports) {
      upsertEntity(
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
      upsertEntity(
        `participant:${loc.participantId}`,
        'participant',
        Number(loc.latitude),
        Number(loc.longitude),
        loc.displayName ?? 'Participant',
        '#a78bfa',
        { label: loc.displayName ?? 'Participant', capturedAt: loc.capturedAt },
      );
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
  }, [dronePositions, reports, participantLocations, socketConnected, nowMs]);

  return (
    <div style={{ marginBottom: 12 }}>
      <div
        ref={containerRef}
        style={{
          width: '100%',
          height,
          borderRadius: 10,
          overflow: 'hidden',
          background: '#020617',
          position: 'relative',
        }}
      />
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
