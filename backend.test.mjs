// Offline tests. The API, state file and HTTP request/response are all in memory.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deskTool } from './live.js';
import { relayServer } from './serve.mjs';
import { setup, verifiedAgentId } from './setup.mjs';

function workspace() {
  const w = {
    state: {}, mutations: [],
    load: async () => structuredClone(w.state),
    persist: async record => { w.state = structuredClone(record); },
    api: async (path, method = 'GET', data) => {
      const operation = method + ' ' + path;
      if (method !== 'GET') w.mutations.push(operation);
      switch (operation) {
        case 'POST tools':
        case 'PATCH tools/tool_demo':
          w.tool = { ...data, id: 'tool_demo' };
          return w.tool;
        case 'POST agents/create':
        case 'PATCH agents/agent_demo':
          if (w.interrupt) throw Error('Setup interrupted');
          w.agent = { ...data, agent_id: 'agent_demo' };
          return w.agent;
        case 'GET agents/agent_demo': return w.agent;
        case 'GET tools/tool_demo': return w.tool;
        default: assert.fail('Unexpected operation ' + operation);
      }
    }
  };
  return w;
}

test('setup creates one client tool and one private agent, then reuses both', async () => {
  const w = workspace();
  await setup(w);
  assert.equal(w.tool.tool_config.name, 'routeDesk');
  assert.equal(w.tool.tool_config.type, 'client');
  assert.equal(w.tool.tool_config.expects_response, true);
  assert.deepEqual(Object.keys(w.state).sort(), ['agentHash', 'agentId', 'toolHash', 'toolId']);
  assert.equal(await setup(w), 'agent_demo');
  assert.equal(await verifiedAgentId(w), 'agent_demo');
  assert.deepEqual(w.mutations, ['POST tools', 'POST agents/create']);
});

test('an interrupted setup reuses its saved tool on retry', async () => {
  const w = workspace();
  w.interrupt = true;
  await assert.rejects(setup(w), /interrupted/);
  assert.equal(w.state.toolId, 'tool_demo');
  assert.equal(w.state.agentId, undefined);
  w.interrupt = false;
  await setup(w);
  assert.deepEqual(w.mutations, ['POST tools', 'POST agents/create', 'POST agents/create']);
});

test('changed local definitions update only the matched resources', async () => {
  const w = workspace();
  await setup(w);
  w.state.agentHash = w.state.toolHash = 'old';
  await setup(w);
  assert.deepEqual(w.mutations.slice(2), ['PATCH tools/tool_demo', 'PATCH agents/agent_demo']);
});

for (const [label, modify] of [
  ['unrecognized agent', agent => { agent.name = 'Other project'; }],
  ['additional tool', agent => { agent.conversation_config.agent.prompt.tool_ids.push('other'); }],
  ['missing authentication', agent => { delete agent.platform_settings.auth; }],
  ['enabled recording', agent => { agent.platform_settings.privacy.record_voice = true; }],
  ['indefinite retention', agent => { agent.platform_settings.privacy.retention_days = -1; }],
  ['disabled transcript cleanup', agent => { agent.platform_settings.privacy.delete_transcript_and_pii = false; }],
  ['long calls', agent => { agent.conversation_config.conversation.max_duration_seconds = 600; }],
  ['burst billing', agent => { agent.platform_settings.call_limits.bursting_enabled = true; }]
]) {
  test('preflight blocks ' + label, async () => {
    const w = workspace();
    await setup(w);
    modify(w.agent);
    await assert.rejects(verifiedAgentId(w));
    await assert.rejects(setup(w));
    assert.equal(w.mutations.length, 2);
  });
}

const origin = 'http://127.0.0.1:8787';
const headers = { host: '127.0.0.1:8787', origin, 'x-relay': 'start', 'sec-fetch-site': 'same-origin' };
const signedUrl = 'wss://api.elevenlabs.io/v1/convai/conversation?signature=simulated';
function serverFor(sign) {
  return relayServer({ port: 8787, html: 'desk', bundle: 'client', sign });
}

// Send synthetic request events, without binding a port or opening a socket.
function send(server, req = {}) {
  return new Promise(resolve => {
    const response = {
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      writeHead(status, extra) { this.status = status; Object.assign(this.headers, extra); },
      end(body) { resolve({ status: this.status, body, headers: this.headers }); }
    };
    server.emit('request', { method: 'POST', url: '/session', headers, ...req }, response);
  });
}

test('only the built demo and bundled client are served', async () => {
  const server = serverFor(() => assert.fail('Unexpected signing call'));
  for (const [url, expected] of [['/', 'desk'], ['/live.js', 'client']]) {
    const r = await send(server, { method: 'GET', url });
    assert.equal(r.body, expected);
    assert.equal(r.headers['X-Frame-Options'], 'DENY');
  }
  for (const url of ['/.relay-local.json', '/.env', '/setup.mjs']) {
    assert.equal((await send(server, { method: 'GET', url })).status, 404);
  }
});

test('signing requires a same-origin POST from the local page', async () => {
  let count = 0;
  const server = serverFor(() => { count++; return signedUrl; });
  assert.equal((await send(server, { method: 'GET' })).status, 405);
  for (const overrides of [
    { host: 'localhost:8787' }, { origin: undefined }, { origin: 'https://example.invalid' },
    { 'x-relay': undefined }, { 'sec-fetch-site': 'cross-site' }
  ]) {
    assert.equal((await send(server, { headers: { ...headers, ...overrides } })).status, 403);
  }
  assert.equal(count, 0);
  const result = await send(server);
  assert.equal(count, 1);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.deepEqual(JSON.parse(result.body), { signedUrl });
});

test('a pending signing request blocks a second one', async () => {
  let release;
  const server = serverFor(() => new Promise(resolve => { release = resolve; }));
  const first = send(server);
  assert.equal((await send(server)).status, 429);
  release(signedUrl);
  assert.equal((await first).status, 200);
});

test('invalid URLs and upstream errors produce a generic response', async () => {
  for (const sign of [
    () => 'wss://api.elevenlabs.io.example.invalid/?signature=simulated',
    () => 'ws://api.elevenlabs.io/?signature=simulated',
    () => 'wss://api.elevenlabs.io/unsigned',
    () => { throw Error('simulated provider detail'); }
  ]) {
    const response = await send(serverFor(sign));
    assert.equal(response.status, 502);
    assert.doesNotMatch(response.body, /simulated/);
  }
});

test('the client accepts just topic and action while the call is active', async () => {
  let closed = false;
  const requests = [];
  const tool = deskTool(x => { requests.push(x); return { status: 'available' }; }, () => closed);
  const args = { topic: 'tap', action: 'check' };
  assert.equal(JSON.parse(await tool(args)).status, 'available');
  for (const bad of [null, {}, { ...args, text: 'extra' }, { ...args, action: 3 }]) {
    assert.equal(JSON.parse(await tool(bad)).status, 'unavailable');
  }
  closed = true;
  assert.equal(JSON.parse(await tool(args)).status, 'unavailable');
  assert.deepEqual(requests, [args]);
});

test('a client-tool failure does not claim a connection or expose internal details', async () => {
  const tool = deskTool(() => { throw Error('simulated failure'); }, () => false);
  const result = await tool({ topic: 'tap', action: 'transfer' });
  assert.equal(JSON.parse(result).connected, false);
  assert.doesNotMatch(result, /simulated failure/);
});
