// Local, single-person demo. No static directory or public signing endpoint.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { request, verifiedAgentId } from './setup.mjs';

// Verification and signing share one deadline. Never move on to the next
// request if cancellation happened while a file or response was loading.
export async function signPrivateSession(signal, { api = request, load } = {}) {
  signal.throwIfAborted();
  async function get(endpoint) {
    signal.throwIfAborted();
    const result = await api(endpoint, 'GET', undefined, signal);
    signal.throwIfAborted();
    return result;
  }
  const id = await verifiedAgentId({ api: get, load });
  const answer = await get('conversation/get-signed-url?agent_id=' + encodeURIComponent(id));
  return answer.signed_url;
}

export function relayServer({ port, html, bundle, sign, signTimeoutMs = 20000 }) {
  const host = '127.0.0.1:' + port;
  const origin = 'http://' + host;
  let signing = false;
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self)');
    function reply(status, data = '', type = 'text/plain') {
      res.writeHead(status, { 'Content-Type': type + '; charset=utf-8' });
      res.end(data);
    }
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin)) return reply(403);
    if (req.method === 'GET' && req.url === '/') return reply(200, html, 'text/html');
    if (req.method === 'GET' && req.url === '/live.js') return reply(200, bundle, 'text/javascript');
    if (req.url !== '/session') return reply(404);
    if (req.method !== 'POST') return reply(405);
    if (req.headers.origin !== origin || req.headers['x-relay'] !== 'start' ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) return reply(403);
    if (res.destroyed || res.writableEnded) return;
    if (signing) return reply(429);
    signing = true;
    const controller = new AbortController();
    const { signal } = controller;
    let disconnected = false;
    function disconnect() {
      disconnected = true;
      controller.abort();
    }
    // A normal POST can finish reading before the response is ready.
    res.once('close', disconnect);
    const deadline = setTimeout(() => controller.abort(), signTimeoutMs);
    let stopWaiting;
    const stopped = new Promise(resolve => { stopWaiting = resolve; });
    signal.addEventListener('abort', stopWaiting, { once: true });
    try {
      const result = await Promise.race([sign(signal), stopped]);
      signal.throwIfAborted();
      if (res.destroyed || res.writableEnded) return;
      const url = new URL(result);
      if (url.protocol !== 'wss:' || !url.hostname.endsWith('.elevenlabs.io') ||
          url.username || url.password || url.port || url.hash || !url.search) throw Error();
      return reply(200, JSON.stringify({ signedUrl: url.href }), 'application/json');
    } catch {
      if (disconnected || res.destroyed || res.writableEnded) return;
      if (signal.aborted) return reply(504, 'Private session setup timed out.');
      return reply(502, 'Could not start a private session. Check your account, key permissions and connection.');
    } finally {
      clearTimeout(deadline);
      signal.removeEventListener('abort', stopWaiting);
      res.off('close', disconnect);
      signing = false;
    }
  });
}

async function main() {
  const port = Number(process.env.PORT || 8787);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Choose a valid PORT from 1024 to 65535.');
  const { build } = await import('esbuild');
  const [html, client] = await Promise.all([
    readFile(new URL('index.html', import.meta.url)),
    build({
      entryPoints: [fileURLToPath(new URL('live.js', import.meta.url))],
      bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022',
      minify: true, sourcemap: false
    })
  ]);
  const server = relayServer({ port, html, bundle: client.outputFiles[0].contents, sign: signPrivateSession });
  server.on('error', err => { console.error('Could not open localhost:', err.code); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => {
    console.log('Relay is local at http://127.0.0.1:' + port + '/  ·  Press Ctrl+C to stop.');
    if (!process.env.ELEVENLABS_API_KEY) console.log('Live sessions require ELEVENLABS_API_KEY and npm run setup.');
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.code === 'ERR_MODULE_NOT_FOUND' ? 'Run npm install first.' : error.message);
    process.exitCode = 1;
  });
}
