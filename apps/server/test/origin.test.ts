// Which web pages may use the API: only TeamBot's own. Anything a person visits can send requests to this machine.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/api.js';
import type { App } from '../src/app.js';
import { addAgent, general, testApp } from './helpers.js';

let current: App | null = null;
let server: FastifyInstance | null = null;
afterEach(async () => {
  await server?.close();
  await current?.runtime.stop();
  current = server = null;
});

async function setup(publicUrl = '') {
  const t = testApp();
  current = t.app;
  t.app.cfg.publicUrl = publicUrl;
  server = await buildServer(t.app);
  await server.ready();
  return { ...t, server };
}

const HOME = { host: 'localhost:8787', origin: 'http://localhost:8787' };

describe('requests from other websites', () => {
  it('cannot change anything, with or without sign-in', async () => {
    const { app, server } = await setup();
    const pause = (headers: Record<string, string>) => server.inject({ method: 'POST', url: '/api/system/pause', headers });
    expect((await pause({ host: 'localhost:8787', origin: 'https://evil.example' })).statusCode).toBe(403);
    // Another program's page on this machine is another site too.
    expect((await pause({ host: 'localhost:8787', origin: 'http://localhost:3000' })).statusCode).toBe(403);
    expect(app.runtime.pausedAll).toBe(false);
    expect((await pause(HOME)).statusCode).toBe(200);
    // Programs that aren't browsers (curl, scripts) send no origin.
    expect((await server.inject({ method: 'POST', url: '/api/system/resume', headers: { host: '127.0.0.1:8787' } })).statusCode).toBe(200);
  });

  it('cannot listen to live events, even signed in or from a sandboxed frame', async () => {
    const { server } = await setup();
    await server.listen({ host: '127.0.0.1', port: 0 });
    const { port } = server.server.address() as AddressInfo;
    /** The status a browser's upgrade request gets: 101 when it may listen. */
    const listen = (headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const upgrade = { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' };
        const req = http.get({ host: '127.0.0.1', port, path: '/api/ws', agent: false, headers: { ...upgrade, ...headers } }, (res) => {
          res.destroy();
          resolve(res.statusCode!);
        });
        req.on('upgrade', (_res, socket) => {
          socket.destroy();
          resolve(101);
        });
        req.on('error', reject);
      });
    expect(await listen({ host: 'localhost:8787', origin: 'https://evil.example' })).toBe(403);
    expect(await listen({ host: 'localhost:8787', origin: 'null' })).toBe(403);
    expect(await listen(HOME)).toBe(101);

    const on = await server.inject({ method: 'POST', url: '/api/team/enable', payload: { password: 'owner password 1' } });
    const cookie = String(on.headers['set-cookie']).split(';')[0];
    expect(await listen({ ...HOME, origin: 'https://evil.example', cookie })).toBe(403);
    expect(await listen({ ...HOME, cookie })).toBe(101);
  });

  it("cannot pose as this machine by pointing their own name at it (DNS rebinding)", async () => {
    const { app, server } = await setup();
    const rebound = { host: 'evil.example:8787', origin: 'http://evil.example:8787' };
    const read = await server.inject({ url: '/api/bootstrap', headers: { host: rebound.host } });
    expect(read.statusCode).toBe(403);
    // Someone who really opens TeamBot by that name is told what to set.
    expect(read.json().error).toContain('TEAMBOT_PUBLIC_URL');
    expect((await server.inject({ method: 'PUT', url: '/api/secrets/EVIL', payload: { value: 'planted' }, headers: rebound })).statusCode).toBe(403);
    expect(app.vault.names()).not.toContain('EVIL');
    for (const host of ['localhost:8787', 'app.localhost:8787', '127.0.0.1:8787', '[::1]:8787', '192.168.1.20:8787', 'my-pc:8787']) {
      expect((await server.inject({ url: '/api/auth', headers: { host } })).statusCode, host).toBe(200);
    }
  });

  it('TeamBot opened at TEAMBOT_PUBLIC_URL works, also behind a proxy that rewrites the Host header', async () => {
    const { server } = await setup('https://teambot.example.com');
    const post = (headers: Record<string, string>) => server.inject({ method: 'POST', url: '/api/system/resume', headers });
    expect((await post({ host: 'teambot.example.com', origin: 'https://teambot.example.com' })).statusCode).toBe(200);
    expect((await post({ host: '127.0.0.1:8787', origin: 'https://teambot.example.com' })).statusCode).toBe(200);
    expect((await post({ host: 'teambot.example.com', origin: 'https://evil.example' })).statusCode).toBe(403);
  });

  it('webhooks still arrive at any address: they carry their own token', async () => {
    const { app, server } = await setup();
    const ops = addAgent(app, 'Ops');
    const s = app.store.createSchedule({ agentId: ops.id, name: 'Hook', trigger: 'webhook', cron: '', prompt: 'x', token: 'secret-token', channelId: general(app).id, enabled: true });
    const call = (token: string) => server.inject({ method: 'POST', url: `/api/hooks/${s.id}`, payload: {}, headers: { host: 'tunnel.example', 'x-teambot-token': token } });
    expect((await call('secret-token')).statusCode).toBeLessThan(300);
    expect((await call('wrong')).statusCode).toBe(404);
  });
});
