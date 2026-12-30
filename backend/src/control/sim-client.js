export class SimClient {
    baseUrl;
    constructor(baseUrl) {
        this.baseUrl = baseUrl;
    }
    async call(method, path, body) {
        const res = await fetch(`${this.baseUrl}${path}`, {
            method,
            headers: { 'content-type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const json = (await res.json());
        if (!res.ok)
            throw new Error(json.error ?? `simulator responded ${res.status}`);
        return json;
    }
    devices() {
        return this.call('GET', '/devices');
    }
    state() {
        return this.call('GET', '/state');
    }
    control(body) {
        return this.call('POST', '/control', body);
    }
    command(cmd) {
        return this.call('POST', '/command', cmd);
    }
    addDrone(body) {
        return this.call('POST', '/drones', body);
    }
    removeDrone(id) {
        return this.call('DELETE', `/drones/${encodeURIComponent(id)}`);
    }
    async reachable() {
        try {
            await this.call('GET', '/health');
            return true;
        }
        catch {
            return false;
        }
    }
}
