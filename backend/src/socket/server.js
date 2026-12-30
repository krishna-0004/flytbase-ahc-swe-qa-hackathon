import { Server } from 'socket.io';
import { CLIENT_EVENTS, SIM_EVENTS } from '@cockpit/protocol';
export function attachSocket(httpServer, deps) {
    const origin = deps.corsOrigin.includes('*') ? '*' : deps.corsOrigin;
    const io = new Server(httpServer, {
        cors: { origin },
        pingInterval: 3000,
        pingTimeout: 4000,
    });
    const faults = () => deps.faults?.();
    const publish = (msg) => {
        const f = faults();
        if (f?.shouldDrop(msg.topic))
            return;
        if (!msg.topic.endsWith('/alerts'))
            deps.retained.set(msg.topic, msg.payload);
        const emit = () => {
            io.of('/').to(msg.topic).emit(msg.topic, msg.payload);
            deps.onPublish?.(msg);
        };
        const delay = f?.delayFor() ?? 0;
        if (delay > 0)
            setTimeout(emit, delay);
        else
            emit();
    };
    io.of('/').use((_socket, next) => {
        if (faults()?.socketRefused())
            return next(new Error('unavailable'));
        next();
    });
    io.of('/').on('connection', (socket) => {
        socket.on(CLIENT_EVENTS.SUBSCRIBE, ({ topic }) => {
            if (typeof topic !== 'string')
                return;
            socket.join(topic);
            const last = deps.retained.get(topic);
            if (last !== undefined)
                socket.emit(topic, last);
        });
        socket.on(CLIENT_EVENTS.UNSUBSCRIBE, ({ topic }) => {
            if (typeof topic === 'string')
                socket.leave(topic);
        });
        socket.on(CLIENT_EVENTS.COMMAND, async (cmd, ack) => {
            const reply = (a) => ack?.(a);
            if (!cmd || typeof cmd.deviceId !== 'string' || typeof cmd.type !== 'string') {
                return reply({ ok: false, error: 'invalid command' });
            }
            reply(await deps.onCommand(cmd));
        });
    });
    const sim = io.of('/sim');
    sim.use((socket, next) => {
        if (socket.handshake.auth?.secret !== deps.simSharedSecret)
            return next(new Error('unauthorized'));
        if (faults()?.simRefused())
            return next(new Error('unavailable'));
        next();
    });
    sim.on('connection', (socket) => {
        deps.onSimStatus(true);
        socket.on(SIM_EVENTS.PUBLISH, (msg) => {
            if (msg && typeof msg.topic === 'string')
                publish(msg);
        });
        socket.on('disconnect', () => deps.onSimStatus(sim.sockets.size > 0));
    });
    return {
        io,
        publish,
        kickClients: () => io.of('/').disconnectSockets(true),
        kickSimulator: () => sim.disconnectSockets(true),
    };
}
