import { topic } from '@cockpit/protocol';
export class VideoController {
    opts;
    enabled = new Set();
    modes = new Map();
    /** Paths temporarily removed by a fault while the stream still counts as enabled. */
    paused = new Set();
    constructor(opts) {
        this.opts = opts;
    }
    pathName(deviceId) {
        return deviceId;
    }
    publicUrl(deviceId) {
        return `${this.opts.whepPublicUrl}/${this.pathName(deviceId)}/whep`;
    }
    async isUp() {
        try {
            const res = await fetch(`${this.opts.apiUrl}/v3/paths/list`);
            return res.ok;
        }
        catch {
            return false;
        }
    }
    isEnabled(deviceId) {
        return this.enabled.has(deviceId);
    }
    sampleFile(deviceId) {
        const files = this.opts.sampleFiles;
        const n = Number(deviceId.match(/(\d+)$/)?.[1] ?? 1);
        return files[(Math.max(1, n) - 1) % files.length];
    }
    ffmpegCommand(deviceId, mode) {
        const input = `ffmpeg -re -stream_loop -1 -i ${this.sampleFile(deviceId)} -an`;
        const out = '-f rtsp rtsp://localhost:$RTSP_PORT/$MTX_PATH';
        switch (mode) {
            case 'stutter':
                return `${input} -vf fps=3 -c:v libx264 -preset ultrafast -tune zerolatency -g 6 -pix_fmt yuv420p ${out}`;
            case 'degrade':
                return `${input} -vf scale=320:180 -c:v libx264 -preset ultrafast -tune zerolatency -b:v 80k -maxrate 80k -bufsize 160k -g 50 -pix_fmt yuv420p ${out}`;
            default:
                return `${input} -c:v copy ${out}`;
        }
    }
    mode(deviceId) {
        return this.modes.get(deviceId) ?? 'normal';
    }
    async addPath(deviceId) {
        const name = this.pathName(deviceId);
        const res = await fetch(`${this.opts.apiUrl}/v3/config/paths/add/${name}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ runOnInit: this.ffmpegCommand(deviceId, this.mode(deviceId)), runOnInitRestart: true }),
        });
        if (!res.ok && res.status !== 400)
            throw new Error(`video api responded ${res.status}`);
    }
    async deletePath(deviceId) {
        const name = this.pathName(deviceId);
        const res = await fetch(`${this.opts.apiUrl}/v3/config/paths/delete/${name}`, { method: 'DELETE' });
        if (!res.ok && res.status !== 404)
            throw new Error(`video api responded ${res.status}`);
    }
    /** Swap the ffmpeg pipeline for an enabled stream; the player reconnects on its own. */
    async setMode(deviceId, mode) {
        if (this.mode(deviceId) === mode)
            return;
        this.modes.set(deviceId, mode);
        if (this.enabled.has(deviceId) && !this.paused.has(deviceId)) {
            await this.deletePath(deviceId);
            await this.addPath(deviceId);
        }
    }
    /** Remove the path without telling the cockpit the stream is off (freeze / flicker). */
    async pause(deviceId) {
        if (!this.enabled.has(deviceId) || this.paused.has(deviceId))
            return;
        this.paused.add(deviceId);
        await this.deletePath(deviceId);
    }
    async resume(deviceId) {
        if (!this.paused.delete(deviceId))
            return;
        if (this.enabled.has(deviceId))
            await this.addPath(deviceId);
    }
    async start(deviceId) {
        this.paused.delete(deviceId);
        await this.addPath(deviceId);
        this.enabled.add(deviceId);
        this.announce(deviceId);
    }
    async stop(deviceId) {
        await this.deletePath(deviceId);
        this.enabled.delete(deviceId);
        this.paused.delete(deviceId);
        this.announce(deviceId);
    }
    announce(deviceId) {
        const payload = this.enabled.has(deviceId)
            ? { enabled: true, url: this.publicUrl(deviceId) }
            : { enabled: false, url: null };
        this.opts.publish({ topic: topic(this.opts.orgId, deviceId, 'video'), payload });
    }
}
