import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { controlRouter } from './control/router.js';
import { FaultController } from './control/faults.js';
import { SimClient } from './control/sim-client.js';
import { VideoController } from './control/video.js';
import { RetainedStore } from './socket/retained.js';
import { attachSocket } from './socket/server.js';
import { registerModules } from './modules/registry.js';
import { createEventWriter, createTransactionRunner } from './shared/index.js';
const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
export function createApp(opts) {
    const app = express();
    const httpServer = createServer(app);
    const retained = new RetainedStore();
    const sim = new SimClient(opts.simUrl);
    const startedAt = Date.now();
    let simConnected = false;
    let faults;
    const incidentRuntime = {};
    const hub = attachSocket(httpServer, {
        simSharedSecret: opts.simSharedSecret,
        corsOrigin: opts.corsOrigin,
        retained,
        onCommand: async (cmd) => {
            try {
                return await sim.command(cmd);
            }
            catch (e) {
                return { ok: false, error: e.message };
            }
        },
        onSimStatus: (connected) => {
            simConnected = connected;
        },
        faults: () => faults,
        onPublish: (msg) => incidentRuntime.onPublish?.(msg),
    });
    const video = new VideoController({
        apiUrl: opts.videoApiUrl,
        rtspInternal: opts.videoRtspInternal,
        whepPublicUrl: opts.videoWhepPublicUrl,
        sampleFiles: opts.videoSampleFiles,
        orgId: opts.orgId,
        publish: hub.publish,
    });
    faults = new FaultController({
        kickClients: hub.kickClients,
        kickSimulator: hub.kickSimulator,
        video,
        droneIds: async () => (await sim.devices()).filter((d) => d.type === 'drone').map((d) => d.id),
    });
    app.use(cors({ origin: opts.corsOrigin.includes('*') ? '*' : opts.corsOrigin }));
    app.use(express.json());
    app.use((req, _res, next) => {
        if (req.method !== 'GET')
            console.log(`[backend] ${req.method} ${req.path} from ${req.ip} ua=${(req.get('user-agent') ?? '').slice(0, 40)} ref=${req.get('referer') ?? '-'}`);
        next();
    });
    app.get('/api/health', async (_req, res) => {
        res.json({
            status: 'ok',
            simulator: simConnected ? 'connected' : 'disconnected',
            video: (await video.isUp()) ? 'up' : 'down',
            uptime: Math.round((Date.now() - startedAt) / 1000),
        });
    });
    app.get('/api/devices', async (_req, res) => {
        try {
            const devices = await sim.devices();
            res.json({ devices, orgId: opts.orgId });
        }
        catch (e) {
            res.status(502).json({ error: e.message });
        }
    });
    app.use('/api/control', controlRouter(sim, video, faults));
    const clock = opts.clock ?? (() => Date.now());
    const withTransaction = opts.db ? createTransactionRunner(opts.db) : null;
    const eventWriter = opts.eventWriter ?? createEventWriter({ clock });
    registerModules({ app, io: hub.io, publish: hub.publish, sim, video, retained, faults, db: opts.db ?? null, withTransaction, eventWriter, clock, operatorKey: opts.operatorKey, orgId: opts.orgId, incidentRuntime });
    app.get('/dashboard', (_req, res) => res.sendFile(join(publicDir, 'dashboard.html')));
    app.use('/dashboard', express.static(publicDir));
    app.get('/', (_req, res) => res.redirect('/dashboard'));
    return { app, httpServer, io: hub.io, publish: hub.publish, sim, video, retained, faults };
}
