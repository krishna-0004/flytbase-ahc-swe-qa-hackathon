import { config } from '../config';
export async function apiFetch(path, opts = {}) {
    const headers = {};
    if (opts.body !== undefined)
        headers['content-type'] = 'application/json';
    const res = await fetch(`${config.apiUrl}${path}`, {
        method: opts.method ?? 'GET',
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    let json;
    try {
        json = (await res.json());
    }
    catch {
        json = undefined;
    }
    if (!res.ok)
        throw new Error(json?.error ?? `request failed (${res.status})`);
    return json;
}
