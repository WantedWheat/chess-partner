// Runs the same coach function as a plain Node server: on your laptop, a home PC, or any host
// (Render, Fly.io, a VPS…). This is the bridge to having your own server later.
//
//   ACCESS_CODE=… GEMINI_API_KEY=… node functions/node-server.js
//   (or put them in a .env file and run:  node --env-file=.env functions/node-server.js)
//
// PORT (default 8787) and HOST (default 127.0.0.1; use 0.0.0.0 on a real server) are optional.
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { handle } from './handler.js';

/** Converts Node's request to a standard Request, runs the handler, and writes the Response back. */
export function createNodeServer(env = process.env, deps = {}) {
  return http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (v != null) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      const hasBody = !['GET', 'HEAD'].includes(req.method);
      const request = new Request(`http://${req.headers.host || 'localhost'}${req.url}`, {
        method: req.method,
        headers,
        body: hasBody && chunks.length ? Buffer.concat(chunks) : undefined,
      });
      const response = await handle(request, env, deps);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT) || 8787;
  const host = process.env.HOST || '127.0.0.1';
  createNodeServer().listen(port, host, () => {
    console.log(`Coach function running on http://${host}:${port} (GET /health, POST /coach)`);
    if (!process.env.ACCESS_CODE) console.log('Set ACCESS_CODE before using it.');
  });
}
