// Offline only. Deferred promises reproduce browser and SDK timing without a microphone.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createLiveClient, deskTool } from './live.js';

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

const check = { topic: 'tap', action: 'check' };
const signedUrl = 'wss://api.elevenlabs.io/v1/convai/conversation?signature=fictional';
const user = message => ({ source: 'user', message });
function rig(overrides = {}) {
  const r = {
    lines: [], statuses: [], ends: [], routes: [], messages: [], stops: 0, requests: [],
    starting: deferred(),
    sdk: {
      endSession() { r.stops++; },
      sendUserMessage(text) { r.messages.push(text); }
    }
  };
  const start = createLiveClient({
    canUseMic: () => true,
    loadSDK: async () => ({ Conversation: { startSession(options) {
      r.options = options;
      r.starting.resolve();
      return r.connection?.promise ?? r.sdk;
    } } }),
    request: async (path, init) => {
      r.requests.push({ path, init });
      return { ok: true, json: async () => ({ signedUrl }) };
    },
    ...overrides
  });
  r.start = signal => start({
    signal,
    onStatus: status => r.statuses.push(status),
    onEnd: reason => r.ends.push(reason),
    onLine: (...line) => r.lines.push(line),
    routeDesk: p => { r.routes.push(p); return { status: 'available' }; }
  });
  return r;
}

test('tool accepts the configured enums and rejects free text and inherited fields', async () => {
  const spec = JSON.parse(await readFile(new URL('./tool.json', import.meta.url), 'utf8'));
  const { topic, action } = spec.parameters.properties;
  const route = deskTool(() => ({ status: 'ok' }), () => false);
  for (const t of topic.enum) for (const a of action.enum) {
    assert.equal(JSON.parse(await route({ topic: t, action: a })).status, 'ok');
  }
  for (const bad of [
    { ...check, action: 'call me' }, { ...check, topic: 'personal detail' },
    Object.assign(Object.create(check), { x: 1, y: 2 })
  ]) assert.equal(JSON.parse(await route(bad)).status, 'unavailable');
});

test('no signing for unsupported browsers, prior cancellation or duplicate starts', async () => {
  const disabled = rig({ canUseMic: () => false });
  await assert.rejects(disabled.start(), /microphone/);
  assert.equal(disabled.requests.length, 0);
  const r = rig();
  await assert.rejects(r.start(AbortSignal.abort()), { name: 'AbortError' });
  const pending = r.start();
  await assert.rejects(r.start(), /already/);
  const session = await pending;
  await assert.rejects(r.start(), /already/);
  assert.equal(r.requests.length, 1);
  const [{ path, init }] = r.requests;
  assert.equal(path, '/session');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['X-Relay'], 'start');
  assert.equal(init.mode, 'same-origin');
  assert.equal(r.options.signedUrl, signedUrl);
  await session.end();
  await (await r.start()).end();
  assert.equal(r.requests.length, 2);
});

test('cancel during signing aborts the request and never opens the SDK', async () => {
  const requested = deferred(), signer = deferred(), cancel = new AbortController();
  const r = rig({ request: (path, init) => { requested.resolve(init.signal); return signer.promise; } });
  const pending = r.start(cancel.signal);
  const signal = await requested.promise;
  cancel.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(signal.aborted, true);
  signer.resolve({ ok: true, json: async () => ({ signedUrl }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(r.options, undefined);
});

test('late SDK session after cancellation closes without touching a replacement call', async () => {
  const r = rig(), cancel = new AbortController();
  const late = r.connection = deferred();
  const pending = r.start(cancel.signal);
  await r.starting.promise;
  const stale = r.options;
  cancel.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  r.connection = null;
  const replacement = await r.start();
  late.resolve(r.sdk);
  await new Promise(resolve => setImmediate(resolve));
  stale.onConnect();
  stale.onMessage(user('yes'));
  stale.onDisconnect();
  assert.equal(r.stops, 1);
  assert.deepEqual(r.ends, []);
  assert.deepEqual(r.lines, []);
  assert.equal(r.statuses.at(-1), 'Connecting');
  await replacement.end();
  assert.equal(r.stops, 2);
});

test('startup deadline covers a stalled SDK, not just the signing request', async () => {
  const r = rig({ timeoutMs: 10 });
  r.connection = deferred();
  await assert.rejects(r.start(), /Cannot start/);
  assert.deepEqual(r.ends, []);
  r.connection.reject(Error('late provider failure'));
  r.connection = null;
  await (await r.start()).end();
});

test('signing and startup failures never surface provider details or stale callbacks', async () => {
  for (const request of [
    async () => { throw Error('fictional secret'); },
    async () => ({ ok: false }),
    async () => ({ ok: true, json: async () => ({ signedUrl: 'http://invalid' }) }),
    async () => ({ ok: true, json: async () => ({ signedUrl: 'wss://api.elevenlabs.io.invalid/?signature=x' }) })
  ]) {
    const r = rig({ request });
    await assert.rejects(r.start(), /^Error: Cannot start a private call/);
    assert.equal(r.options, undefined);
  }
  const r = rig();
  r.connection = deferred();
  const pending = r.start();
  await r.starting.promise;
  r.connection.reject(Error('fictional secret'));
  await assert.rejects(pending, /^Error: Cannot start a private call/);
  r.options.onMessage(user('yes'));
  assert.deepEqual(r.lines, []);
});

test('disconnect before startup resolves never exposes a usable session', async () => {
  const r = rig();
  r.connection = deferred();
  const pending = r.start();
  await r.starting.promise;
  r.options.onDisconnect();
  await assert.rejects(pending, /Cannot start/);
  r.connection.resolve(r.sdk);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(r.stops, 1);
  assert.deepEqual(r.ends, []);
});

test('ending immediately blocks late tools, messages and sends during slow SDK shutdown', async () => {
  const r = rig(), stop = deferred();
  r.sdk.endSession = () => { r.stops++; return stop.promise; };
  const call = await r.start();
  const { onMessage, onModeChange, onDisconnect, clientTools } = r.options;
  assert.equal(JSON.parse(await clientTools.routeDesk(check)).status, 'available');
  const first = call.end(), second = call.end();
  await assert.rejects(r.start(), /already/);
  onMessage(user('yes'));
  onModeChange({ mode: 'speaking' });
  onDisconnect();
  await call.send('yes');
  assert.equal(JSON.parse(await clientTools.routeDesk(check)).status, 'unavailable');
  assert.deepEqual(r.routes, [check]);
  assert.deepEqual(r.lines, []);
  assert.deepEqual(r.messages, []);
  assert.equal(r.stops, 1);
  assert.equal(r.statuses.at(-1), 'Ending');
  assert.deepEqual(r.ends, []);
  stop.resolve();
  await Promise.all([first, second]);
  assert.equal(r.statuses.at(-1), 'Ended');
  assert.deepEqual(r.ends, ['ended']);
});

test('failed or stalled shutdown reports an error and releases the client for retry', async () => {
  for (const endSession of [
    async () => { throw Error('fictional failure'); },
    () => new Promise(() => {})
  ]) {
    const r = rig({ shutdownMs: 10 });
    r.sdk.endSession = endSession;
    const call = await r.start();
    await call.end();
    assert.deepEqual(r.ends, ['error']);
    assert.equal(r.statuses.at(-1), 'Live session error');
    r.sdk.endSession = () => {};
    await (await r.start()).end();
    assert.deepEqual(r.ends, ['error', 'ended']);
  }
});

test('error, abort and remote disconnect each close once, even with repeated callbacks', async () => {
  for (const reason of ['error', 'abort', 'remote']) {
    const r = rig(), cancel = new AbortController();
    const call = await r.start(cancel.signal);
    if (reason === 'error') r.options.onError('fictional secret');
    if (reason === 'abort') cancel.abort();
    r.options.onDisconnect();
    r.options.onError();
    await call.end();
    assert.deepEqual(r.ends, [reason === 'error' ? 'error' : 'ended']);
    assert.equal(r.stops, reason === 'remote' ? 0 : 1);
  }
});

test('ignore duplicate submissions and reflected text but allow a fresh answer after a question', async () => {
  const r = rig();
  const call = await r.start();
  await Promise.all([call.send(' yes '), call.send('yes')]);
  r.options.onMessage(user('yes'));
  r.options.onMessage({ source: 'ai', message: 'Draft a question?' });
  await call.send('yes');
  assert.deepEqual(r.messages, ['yes', 'yes']);
  assert.deepEqual(r.lines, [['user', 'yes'], ['agent', 'Draft a question?'], ['user', 'yes']]);
  await call.end();
});

test('failed or delayed sends cannot insert consent after a correction', async () => {
  const r = rig(), delivery = deferred();
  const call = await r.start();
  r.sdk.sendUserMessage = async () => { throw Error('fictional provider detail'); };
  await assert.rejects(call.send('yes'), /Could not send the message/);
  assert.deepEqual(r.lines, []);
  r.sdk.sendUserMessage = () => { r.messages.push('yes'); return delivery.promise; };
  const sending = call.send('yes');
  await call.send('yes');
  await assert.rejects(call.send('later'), /still being sent/);
  r.options.onMessage(user('No, stop'));
  delivery.resolve();
  await sending;
  assert.deepEqual(r.lines, [['user', 'No, stop']]);
  assert.deepEqual(r.messages, ['yes']);
  await call.end();
});
