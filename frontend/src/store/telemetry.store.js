import { create } from 'zustand';
const MAX_ALERTS = 20;
const MAX_TRACK = 2000;
let alertSeq = 0;
export const useTelemetryStore = create((set, get) => ({
    devices: [],
    selectedDeviceId: null,
    panRequest: null,
    data: {},
    track: {},
    alerts: [],
    setDevices(devices) {
        const { selectedDeviceId: current, data, track } = get();
        const ids = new Set(devices.map((d) => d.id));
        const stillThere = current !== null && ids.has(current);
        const firstDrone = devices.find((d) => d.type === 'drone')?.id ?? devices[0]?.id ?? null;
        const prune = (rec) => Object.fromEntries(Object.entries(rec).filter(([id]) => ids.has(id)));
        set({ devices, selectedDeviceId: stillThere ? current : firstDrone, data: prune(data), track: prune(track) });
    },
    select(deviceId) {
        set({ selectedDeviceId: deviceId });
    },
    panTo(deviceId) {
        set({ panRequest: { deviceId, seq: (get().panRequest?.seq ?? 0) + 1 } });
    },
    applyPayload(deviceId, attribute, payload) {
        if (attribute === 'alerts') {
            get().pushAlert(deviceId, payload);
            return;
        }
        set((s) => {
            const next = { ...(s.data[deviceId] ?? {}), [attribute]: payload };
            const patch = { data: { ...s.data, [deviceId]: next } };
            if (attribute === 'global_position') {
                const p = payload.position;
                const prev = s.track[deviceId] ?? [];
                const appended = [...prev, [p.longitude, p.latitude, p.elevation]];
                patch.track = { ...s.track, [deviceId]: appended.length > MAX_TRACK ? appended.slice(-MAX_TRACK) : appended };
            }
            return patch;
        });
    },
    pushAlert(deviceId, alert) {
        set((s) => {
            const entry = { ...alert, deviceId, id: `a-${++alertSeq}` };
            const alerts = [...s.alerts, entry];
            return { alerts: alerts.length > MAX_ALERTS ? alerts.slice(-MAX_ALERTS) : alerts };
        });
    },
    dismissAlert(id) {
        set((s) => ({ alerts: s.alerts.filter((a) => a.id !== id) }));
    },
    reset() {
        set({ devices: [], selectedDeviceId: null, data: {}, track: {}, alerts: [], panRequest: null });
    },
}));
