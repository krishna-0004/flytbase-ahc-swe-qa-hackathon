import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { attachSocket } from '../src/socket/server.js';

describe('socket heartbeat settings', () => {
  it('detects silent disconnects within 10s via pingInterval + pingTimeout', async () => {
    const httpServer = http.createServer();
    const { io } = attachSocket(httpServer, {
      corsOrigin: ['*'],
      simSharedSecret: 'secret',
      retained: new Map(),
      onSimStatus: () => undefined,
      onCommand: async () => ({ ok: true }),
    });
    try {
      const opts = io.engine.opts;
      expect(opts.pingInterval).toBeGreaterThan(0);
      expect(opts.pingTimeout).toBeGreaterThan(0);
      expect(opts.pingInterval + opts.pingTimeout).toBeLessThanOrEqual(10_000);
    } finally {
      io.close();
      httpServer.close();
    }
  });
});
