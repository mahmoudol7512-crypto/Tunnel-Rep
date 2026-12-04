import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig, type AppConfig } from './config.js';
import { Db } from './db.js';
import { Auth, CSRF_COOKIE, LoginThrottle, parseCookies, safeEqual } from './auth.js';
import { Wireguard } from './wireguard.js';
import { HttpError, Router, readBody, redirect, sendJson, serveStatic, type Ctx } from './http.js';
import { PUBLIC_ROUTES, registerApi, type ApiDeps } from './api.js';

export interface Application {
  server: Server;
  config: AppConfig;
  db: Db;
  auth: Auth;
  wg: Wireguard;
}

function clientIp(request: IncomingMessage): string {
  const raw = request.socket.remoteAddress ?? 'unknown';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function isMutation(method: string): boolean {
  return method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE';
}

export function createApplication(config: AppConfig): Application {
  const db = new Db(config);
  const auth = new Auth(db, config);
  const wg = new Wireguard(config, db);
  const throttle = new LoginThrottle();
  const router = new Router();
  const deps: ApiDeps = { config, db, auth, wg, throttle, startedAt: Date.now() };
  registerApi(router, deps);

  const handle = async (request: IncomingMessage, response: import('node:http').ServerResponse): Promise<void> => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    const pathname = url.pathname;
    const method = request.method ?? 'GET';
    const ip = clientIp(request);

    const frameAncestors = config.allowFrame ? '*' : "'self'";
    if (!config.allowFrame) response.setHeader('x-frame-options', 'SAMEORIGIN');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader(
      'content-security-policy',
      `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors ${frameAncestors}`,
    );
    response.setHeader('x-content-type-options', 'nosniff');

    const session = auth.sessionFromRequest(request);
    const cookies = parseCookies(request.headers.cookie);

    // --- dashboard pages
    if (pathname === '/' || pathname === '/index.html') {
      if (!session) {
        redirect(response, '/login.html');
        return;
      }
      if (await serveStatic(response, config.publicDir, '/index.html')) return;
      sendJson(response, 404, { error: 'Dashboard assets missing' });
      return;
    }
    if (pathname === '/login.html') {
      if (session) {
        redirect(response, '/');
        return;
      }
      if (await serveStatic(response, config.publicDir, '/login.html')) return;
      sendJson(response, 404, { error: 'Login page missing' });
      return;
    }

    // --- API
    const match = router.match(method, pathname);
    if (match) {
      const routeKey = `${method} ${pathname}`;
      const isPublic = PUBLIC_ROUTES.has(routeKey);
      if (!isPublic && !session) {
        sendJson(response, 401, { error: 'Sign in first' });
        return;
      }
      if (isMutation(method) && !isPublic) {
        const header = request.headers['x-csrf-token'];
        const cookie = cookies[CSRF_COOKIE];
        if (typeof header !== 'string' || !cookie || !safeEqual(header, cookie)) {
          sendJson(response, 403, { error: 'Invalid CSRF token' });
          return;
        }
      }
      const ctx: Ctx = {
        req: request,
        res: response,
        url,
        params: match.params,
        body: {},
        ip,
        config,
        csrf: cookies[CSRF_COOKIE] ?? null,
      };
      try {
        if (isMutation(method)) ctx.body = await readBody(request, config.maxBodyBytes);
        const result = await match.handler(ctx);
        if (result !== undefined && !response.headersSent) sendJson(response, 200, result);
        else if (!response.headersSent) sendJson(response, 204, null);
      } catch (error) {
        if (response.headersSent) {
          response.end();
          return;
        }
        if (error instanceof HttpError) {
          sendJson(response, error.status, { error: error.message });
          return;
        }
        console.error(`[api] ${method} ${pathname} failed:`, error);
        sendJson(response, 500, { error: error instanceof Error ? error.message : 'Internal error' });
      }
      return;
    }

    // --- static assets
    if (await serveStatic(response, config.publicDir, pathname)) return;
    if (pathname.startsWith('/api/')) {
      sendJson(response, 404, { error: 'Not found' });
      return;
    }
    sendJson(response, 404, { error: 'Not found' });
  };

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      console.error('[server] unhandled:', error);
      if (!response.headersSent) sendJson(response, 500, { error: 'Internal error' });
      else response.end();
    });
  });

  return { server, config, db, auth, wg };
}

export function listen(app: Application): Promise<number> {
  return new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(app.config.port, app.config.host, () => {
      const address = app.server.address() as AddressInfo;
      resolve(address.port);
    });
  });
}

function main(): void {
  const config = loadConfig();
  const app = createApplication(config);

  const bootstrap = process.env.TW_ADMIN_PASSWORD;
  if (!app.auth.hasPassword() && bootstrap) {
    app.auth.setPassword(bootstrap);
    console.log('[init] admin password taken from TW_ADMIN_PASSWORD');
  }
  if (!app.auth.hasPassword()) {
    console.warn('[warn] no admin password set — run `npm run init` before exposing this panel');
  }

  listen(app)
    .then((port) => {
      console.log(`TunnelWorks ${config.mode} mode — http://${config.host}:${port}`);
      console.log(`interface ${config.wgInterface}, config ${config.mode === 'live' ? config.wgConfigPath : `${config.dataDir}/${config.wgInterface}.conf`}`);
    })
    .catch((error: unknown) => {
      console.error('[fatal] could not start:', error);
      process.exit(1);
    });

  const shutdown = (): void => {
    app.server.close(() => {
      app.db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 4000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const entryPoint = process.argv[1] ? realpathSync(process.argv[1]) : '';
const selfPath = fileURLToPath(import.meta.url);
if (entryPoint === selfPath) main();
