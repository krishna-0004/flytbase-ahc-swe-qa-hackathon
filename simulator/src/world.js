import { DEVICES_TOPIC, topic } from '@cockpit/protocol';
import { Dock } from './dock.js';
import { Drone } from './drone.js';
import { destination } from './geo.js';
import { createRng } from './rng.js';
const DOCK_SPACING_M = 150;
export class World {
    drones = new Map();
    docks = new Map();
    running = false;
    speed;
    tick = 0;
    simTime = 0;
    wind = { speed: 3, direction: 2 };
    rng;
    opts;
    nextIndex = 0;
    devicesDirty = true;
    constructor(opts) {
        this.opts = opts;
        this.speed = opts.speed;
        this.rng = createRng(opts.seed);
        const count = Math.max(0, Math.floor(opts.drones));
        for (let i = 0; i < count; i++)
            this.addDrone({});
    }
    addDrone(req = {}) {
        const i = this.nextIndex++;
        const n = i + 1;
        const pos = typeof req.latitude === 'number' && typeof req.longitude === 'number'
            ? { latitude: req.latitude, longitude: req.longitude }
            : destination(this.opts.home, 90, DOCK_SPACING_M * i);
        const dockId = `dock-${n}`;
        const droneId = `drone-${n}`;
        const name = (req.name ?? '').trim() || `Drone ${n}`;
        const dock = new Dock({ id: dockId, name: `Dock ${n}`, droneId, location: { ...pos, altitude: this.opts.homeElevation } });
        const drone = new Drone({
            id: droneId,
            name,
            dockId,
            home: pos,
            homeElevation: this.opts.homeElevation,
            heading: Math.round((45 + i * 90 + this.rng() * 20 - 10) % 360),
        });
        this.docks.set(dockId, dock);
        this.drones.set(droneId, drone);
        this.devicesDirty = true;
        return {
            drone: { id: droneId, type: 'drone', name, dockId },
            dock: { id: dockId, type: 'dock', name: dock.name, droneId },
        };
    }
    removeDrone(id) {
        const drone = this.drones.get(id);
        if (!drone)
            return false;
        this.drones.delete(id);
        this.docks.delete(drone.dockId);
        this.devicesDirty = true;
        return true;
    }
    /** Returns the devices message once after any add/remove (and on first call). */
    takeDevicesMessage(force = false) {
        if (!this.devicesDirty && !force)
            return null;
        this.devicesDirty = false;
        return { topic: DEVICES_TOPIC, payload: this.devices() };
    }
    start() {
        this.running = true;
    }
    stop() {
        this.running = false;
    }
    reset() {
        this.running = false;
        this.tick = 0;
        this.simTime = 0;
        this.wind = { speed: 3, direction: 2 };
        for (const d of this.drones.values())
            d.reset();
        for (const d of this.docks.values())
            d.reset();
    }
    setSpeed(n) {
        if (Number.isFinite(n) && n > 0)
            this.speed = n;
    }
    command(cmd) {
        const drone = this.drones.get(cmd.deviceId);
        if (!drone)
            return { ok: false, error: 'unknown device' };
        return drone.command(cmd);
    }
    devices() {
        const out = [];
        for (const d of this.docks.values())
            out.push({ id: d.id, type: 'dock', name: d.name, droneId: d.droneId });
        for (const d of this.drones.values())
            out.push({ id: d.id, type: 'drone', name: d.name, dockId: d.dockId });
        return out;
    }
    snapshot() {
        const drones = {};
        for (const d of this.drones.values())
            drones[d.id] = d.snapshot();
        return { running: this.running, speed: this.speed, tick: this.tick, drones };
    }
    step() {
        if (!this.running)
            return [];
        const dt = (this.opts.tickMs * this.speed) / 1000;
        this.tick += 1;
        this.simTime += dt;
        this.updateWind(dt);
        const now = Date.now();
        const slow = this.tick % 2 === 0;
        const out = [];
        const t = (deviceId, attr) => topic(this.opts.orgId, deviceId, attr);
        for (const drone of this.drones.values()) {
            drone.tick(dt);
            out.push({ topic: t(drone.id, 'global_position'), payload: drone.globalPosition(now) });
            out.push({ topic: t(drone.id, 'attitude'), payload: drone.attitude() });
            if (slow) {
                out.push({ topic: t(drone.id, 'heartbeat'), payload: drone.heartbeat(now) });
                out.push({ topic: t(drone.id, 'battery'), payload: drone.batteryPayload() });
                out.push({ topic: t(drone.id, 'flight_status'), payload: drone.flightStatus() });
            }
            for (const alert of drone.drainAlerts())
                out.push({ topic: t(drone.id, 'alerts'), payload: alert });
        }
        for (const dock of this.docks.values()) {
            const drone = this.drones.get(dock.droneId);
            dock.tick(dt, drone?.inAir ?? false);
            if (slow) {
                out.push({ topic: t(dock.id, 'heartbeat'), payload: dock.heartbeat(now) });
                out.push({ topic: t(dock.id, 'dock'), payload: dock.payload(this.wind) });
            }
        }
        return out;
    }
    updateWind(dt) {
        const speed = this.wind.speed + (this.rng() - 0.5) * 0.4 * dt;
        this.wind.speed = Math.min(8, Math.max(0, speed));
        if (this.rng() < 0.02 * dt) {
            const dir = this.wind.direction + (this.rng() < 0.5 ? -1 : 1);
            this.wind.direction = ((dir - 1 + 8) % 8) + 1;
        }
    }
}
