// Offline tests. The API, state file and HTTP request/response are all in memory.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { deskTool } from './live.js';
import { relayServer, signPrivateSession } from './serve.mjs';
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
function serverFor(sign, signTimeoutMs) {
  return relayServer({ port: 8787, html: 'desk', bundle: 'client', sign, signTimeoutMs });
}

// Send synthetic request events, without binding a port or opening a socket.
function exchange(server, req = {}, disconnected = false) {
  let receive;
  const done = new Promise(resolve => { receive = resolve; });
  const response = Object.assign(new EventEmitter(), {
    headers: {}, writes: 0, destroyed: disconnected,
    setHeader(name, value) { this.headers[name] = value; },
    writeHead(status, extra) {
      this.writes++;
      this.status = status;
      Object.assign(this.headers, extra);
    },
    end(body) {
      this.writableEnded = true;
      receive({ status: this.status, body, headers: this.headers });
    },
    disconnect() {
      this.destroyed = true;
      this.emit('close');
    }
  });
  server.emit('request', { method: 'POST', url: '/session', headers, ...req }, response);
  return { done, response };
}

function send(server, req) {
  return exchange(server, req).done;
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

test('the local private agent template explains guidance-only results without adding tools', async () => {
  const w = workspace();
  await setup(w);
  const {prompt, tool_ids} = w.agent.conversation_config.agent.prompt;
  assert.match(prompt, /guidance_only/);
  assert.match(prompt, /Never offer or attempt a transfer or draft on a link-only request/);
  assert.match(prompt, /1-800-325-4715/);
  assert.deepEqual(tool_ids, ['tool_demo']);
  assert.equal(w.agent.platform_settings.auth.enable_auth, true);
});

function pendingSignature() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('closing a tab releases a stalled signing request and ignores its late URL', async () => {
  const first = pendingSignature(), next = pendingSignature();
  const signals = [];
  const server = serverFor(signal => {
    signals.push(signal);
    return signals.length === 1 ? first.promise : next.promise;
  });
  const old = exchange(server);
  old.response.disconnect();
  await flush();
  assert.equal(signals[0]?.aborted, true);
  assert.equal(old.response.listenerCount('close'), 0);
  const fresh = exchange(server);
  assert.equal(signals.length, 2);
  first.resolve(signedUrl);
  await flush();
  assert.equal(old.response.writes, 0);
  assert.equal(signals[1].aborted, false);
  assert.equal((await send(server)).status, 429);
  next.resolve(signedUrl);
  assert.equal((await fresh.done).status, 200);
  assert.equal(fresh.response.writes, 1);
  assert.equal(fresh.response.listenerCount('close'), 0);
});

test('a signing deadline aborts upstream work, sends one generic timeout and allows a manual retry', async () => {
  const late = pendingSignature();
  let signal, attempts = 0;
  const server = serverFor(s => {
    if (++attempts > 1) return signedUrl;
    signal = s;
    return late.promise;
  }, 10);
  const req = exchange(server);
  const guard = setTimeout(() => late.resolve(signedUrl), 400);
  try {
    const result = await req.done;
    assert.equal(result.status, 504);
    assert.equal(result.headers['Cache-Control'], 'no-store');
    assert.doesNotMatch(result.body, /signature|wss:|simulated/);
    assert.equal(signal.aborted, true);
    assert.equal(attempts, 1);
    assert.equal((await send(server)).status, 200);
    late.reject(Error('fictional provider detail'));
    await flush();
    assert.equal(req.response.writes, 1);
    assert.equal(req.response.listenerCount('close'), 0);
  } finally { clearTimeout(guard); }
});

test('a disconnected response never starts signing', async () => {
  let calls = 0;
  const server = serverFor(() => { calls++; return signedUrl; });
  const old = exchange(server, {}, true);
  await flush();
  assert.equal(calls, 0);
  assert.equal(old.response.writes, 0);
  assert.equal((await send(server)).status, 200);
});

test('a disconnect between resolution and response cannot write the signed URL', async () => {
  const pending = pendingSignature();
  const server = serverFor(() => pending.promise);
  const old = exchange(server);
  pending.resolve(signedUrl);
  old.response.disconnect();
  await flush();
  assert.equal(old.response.writes, 0);
  assert.equal((await send(server)).status, 200);
});

test('agent, tool and signing requests share one cancellation signal', async () => {
  const w = workspace();
  await setup(w);
  const { signal } = new AbortController();
  const calls = [];
  const api = async (endpoint, method, body, received) => {
    assert.equal(received, signal);
    assert.equal(method, 'GET');
    assert.equal(body, undefined);
    calls.push(endpoint);
    if (endpoint === 'agents/agent_demo' || endpoint === 'tools/tool_demo') return w.api(endpoint);
    return { signed_url: signedUrl };
  };
  assert.equal(await signPrivateSession(signal, { load: w.load, api }), signedUrl);
  assert.deepEqual(calls, ['agents/agent_demo', 'tools/tool_demo', 'conversation/get-signed-url?agent_id=agent_demo']);
  w.agent.platform_settings.privacy.record_voice = true;
  await assert.rejects(signPrivateSession(signal, { load: w.load, api }), /recording/);
  assert.deepEqual(calls.slice(3), ['agents/agent_demo']);
});

for (const stage of ['before setup', 'loading', 'verifying', 'checking the tool', 'signing']) {
  test('cancellation stops a private start while ' + stage, async () => {
    const w = workspace();
    await setup(w);
    const controller = new AbortController();
    const calls = [];
    function step(label) {
      calls.push(label);
      if (label === stage) controller.abort();
    }
    if (stage === 'before setup') controller.abort();
    await assert.rejects(signPrivateSession(controller.signal, {
      load: async () => { step('loading'); return w.load(); },
      api: async endpoint => {
        if (endpoint === 'agents/agent_demo') {
          step('verifying');
          return w.agent;
        }
        if (endpoint === 'tools/tool_demo') {
          step('checking the tool');
          return w.tool;
        }
        step('signing');
        return { signed_url: signedUrl };
      }
    }), { name: 'AbortError' });
    const steps = ['loading', 'verifying', 'checking the tool', 'signing'];
    assert.deepEqual(calls, steps.slice(0, steps.indexOf(stage) + 1));
  });
}

for (const [reason, change] of [
  ['changed opening', (agent) => { agent.agent.first_message = 'Fictional replacement'; }],
  ['outdated instructions', (agent) => { agent.agent.prompt.prompt = 'Fictional replacement'; }],
  ['missing caller events', (agent) => { agent.conversation.client_events = ['audio']; }],
  ['missing tool events', (agent) => { agent.conversation.client_events = ['user_transcript','agent_response']; }],
  ['another language', (agent) => { agent.agent.language = 'es'; }],
  ['different tool ID', (_, tool) => { tool.id = 'different'; }],
  ['non-client tool', (_, tool) => { tool.tool_config.type = 'webhook'; }],
  ['renamed tool', (_, tool) => { tool.tool_config.name = 'different'; }],
  ['nonblocking tool', (_, tool) => { tool.tool_config.expects_response = false; }],
  ['asynchronous execution', (_, tool) => { tool.tool_config.execution_mode = 'async'; }],
  ['disabled interruption', (_, tool) => { tool.tool_config.interruption_mode = 'disable_during_tool'; }],
  ['changed tool description', (_, tool) => { tool.tool_config.description = 'Fictional replacement'; }],
  ['unbounded wait', (_, tool) => { tool.tool_config.response_timeout_secs = -1; }],
  ['missing parameters', (_, tool) => { tool.tool_config.parameters = null; }],
  ['optional action', (_, tool) => { tool.tool_config.parameters.required.pop(); }],
  ['extra input', (_, tool) => { tool.tool_config.parameters.properties.contact = { type:'string' }; }],
  ['missing action', (_, tool) => { tool.tool_config.parameters.properties.action.enum.pop(); }],
  ['duplicate topic', (_, tool) => { tool.tool_config.parameters.properties.topic.enum.fill('tap'); }],
  ['unconstrained topic', (_, tool) => { delete tool.tool_config.parameters.properties.topic.enum; }]
]) {
  test('private verification blocks signing and changes for ' + reason, async () => {
    const w = workspace();
    await setup(w);
    change(w.agent.conversation_config, w.tool);
    let signed = 0;
    const api = async endpoint => {
      if (!endpoint.startsWith('conversation/')) return w.api(endpoint);
      signed++;
      return { signed_url: signedUrl };
    };
    await assert.rejects(signPrivateSession(new AbortController().signal, { api, load:w.load }), error => {
      assert.doesNotMatch(error.message, /Fictional replacement|tool_demo|agent_demo/);
      return true;
    });
    assert.equal(signed, 0);
    await assert.rejects(setup(w));
    assert.deepEqual(w.mutations, ['POST tools','POST agents/create']);
  });
}

test('preflight tolerates Windows newlines, reordered lists and response metadata', async () => {
  const w = workspace();
  await setup(w);
  const {agent,conversation} = w.agent.conversation_config;
  agent.prompt.prompt = agent.prompt.prompt.replace(/\r?\n/g, '\r\n');
  conversation.client_events.reverse();
  const tool = w.tool.tool_config;
  tool.parameters.properties.topic.enum.reverse();
  tool.parameters.required.reverse();
  tool.execution_mode = 'immediate';
  tool.interruption_mode = 'allow';
  tool.assignments = [];
  w.tool.usage_stats = {total_calls:0};
  assert.equal(await verifiedAgentId(w), 'agent_demo');
  assert.equal(await setup(w), 'agent_demo');
  assert.equal(w.mutations.length, 2);
});

test('a tool read failure is private and requires a fresh manual start', async () => {
  const w = workspace();
  await setup(w);
  let attempts = 0, signed = 0;
  const api = async endpoint => {
    if (endpoint === 'tools/tool_demo' && ++attempts === 1) throw Error('Fictional private failure');
    if (!endpoint.startsWith('conversation/')) return w.api(endpoint);
    signed++;
    return { signed_url: signedUrl };
  };
  const server = serverFor(signal => signPrivateSession(signal, { api, load:w.load }));
  const failed = await send(server);
  assert.equal(failed.status, 502);
  assert.doesNotMatch(failed.body, /Fictional|tool_demo|agent_demo/);
  assert.equal(signed, 0);
  assert.equal(attempts, 1);
  assert.equal((await send(server)).status, 200);
  assert.equal(signed, 1);
});

const hashConfig = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

test('only explicit setup can migrate a recognized prior prompt and it keeps a shorter call limit', async () => {
  const w = workspace();
  await setup(w);
  const {agent_id, ...previous} = structuredClone(w.agent);
  previous.conversation_config.agent.prompt.prompt = 'Fictional earlier instructions';
  w.state.agentHash = hashConfig(previous);
  w.agent = { ...previous, agent_id };
  w.agent.conversation_config.conversation.max_duration_seconds = 60;
  await assert.rejects(verifiedAgentId(w), /instructions/);
  await setup(w);
  assert.equal(w.agent.conversation_config.conversation.max_duration_seconds, 60);
  assert.match(w.agent.conversation_config.agent.prompt.prompt, /guidance_only/);
  assert.equal(await verifiedAgentId(w), agent_id);
  await setup(w);
  assert.deepEqual(w.mutations, ['POST tools','POST agents/create','PATCH agents/agent_demo']);
});

test('a changed local tool can migrate its known predecessor without overwriting a dashboard edit', async () => {
  const w = workspace();
  await setup(w);
  const description = w.tool.tool_config.description;
  w.tool.tool_config.description = 'Fictional prior client instructions';
  w.state.toolHash = hashConfig(w.tool.tool_config);
  await assert.rejects(verifiedAgentId(w), /tool/);
  const original = w.tool.tool_config.description;
  w.tool.tool_config.description = 'Fictional concurrent change';
  await assert.rejects(setup(w), /tool/);
  assert.equal(w.mutations.length, 2);
  w.tool.tool_config.description = original;
  await setup(w);
  assert.equal(w.tool.tool_config.description, description);
  assert.equal(await verifiedAgentId(w), 'agent_demo');
  assert.deepEqual(w.mutations, ['POST tools','POST agents/create','PATCH tools/tool_demo']);
});

test('setup rechecks the stored tool before creating an agent and remembers its ID on failure', async () => {
  const w = workspace();
  const api = w.api;
  w.api = async (...args) => {
    const result = await api(...args);
    if (args[0] === 'tools' && args[1] === 'POST') w.tool.tool_config.expects_response = false;
    return result;
  };
  await assert.rejects(setup(w), /tool/);
  assert.equal(w.state.toolId, 'tool_demo');
  assert.equal(w.state.agentId, undefined);
  await assert.rejects(setup(w), /tool/);
  assert.deepEqual(w.mutations, ['POST tools']);
});
