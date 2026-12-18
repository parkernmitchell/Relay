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
  r.start = (signal, callbacks = {}) => start({
    signal,
    onStatus: status => r.statuses.push(status),
    onEnd: reason => r.ends.push(reason),
    onLine: (...line) => r.lines.push(line),
    routeDesk: p => { r.routes.push(p); return { status: 'available' }; },
    ...callbacks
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

for (const [mode, action, expected] of [
  ['open', 'transfer', 'simulated_pickup'],
  ['away', 'note', 'drafted']
]) {
  test('invalid live requests consume prior consent for ' + action, async () => {
    await import('./desk.js');
    const desk = globalThis.RelayDesk.create(mode);
    const valid = { topic: 'tap', action };
    const routed = [];
    const r = rig();
    const call = await r.start(undefined, {
      onLine: (who, text) => { if (who === 'user') desk.observe(text); },
      routeDesk: params => {
        routed.push(params);
        return desk.tool(params);
      },
      revokeConsent: desk.revokeConsent
    });
    const route = r.options.clientTools.routeDesk;
    const invoke = async params => JSON.parse(await route(params)).status;
    await invoke(check);
    for (const invalid of [
      null, { ...valid, text: 'fictional' }, { ...valid, topic: 'unknown' },
      { ...valid, action: 'book' }, Object.create(valid),
      { topic: 'tap', get action() { throw Error('unreadable'); } }
    ]) {
      r.options.onMessage(user('Yes'));
      const before = routed.length;
      assert.equal(await invoke(invalid), 'unavailable');
      assert.equal(routed.length, before);
      assert.equal(await invoke(valid), 'needs_confirmation');
    }
    r.options.onMessage(user('Yes'));
    assert.equal(await invoke(valid), expected);
    await call.end();
  });
}

async function privateDesk(mode, overrides = {}) {
  await import('./desk.js');
  const { create, echoKey } = globalThis.RelayDesk;
  const desk = create(mode);
  const r = rig(overrides);
  let repeats = 0;
  const call = await r.start(undefined, {
    echoKey, onRepeat: () => repeats++,
    onLine(who, text) {
      r.lines.push([who, text]);
      if (who === 'user') desk.observe(text);
    },
    routeDesk: desk.tool, revokeConsent: desk.revokeConsent
  });
  return {
    ...r, call, desk, repeats: () => repeats,
    heard: message => r.options.onMessage(user(message)),
    ask: message => r.options.onMessage({ source: 'ai', message }),
    async route(action, topic = 'tap') {
      return JSON.parse(await r.options.clientTools.routeDesk({ topic, action }));
    }
  };
}

test('a typed yes to a missed transfer cannot also approve a draft', async t => {
  const s = await privateDesk('drop');
  t.after(s.call.end);
  await s.route('check');
  await s.call.send('Yes!');
  assert.equal((await s.route('transfer')).status, 'stopped');
  s.ask('Would you like a draft?');
  s.heard('yes');
  s.heard('YES.');
  assert.equal((await s.route('note')).status, 'needs_confirmation');
  assert.equal(s.desk.get().note, '');
  assert.equal(s.lines.length, 2);
  await s.call.send('Yes!');
  assert.equal((await s.route('note')).status, 'drafted');
});

test('an old transfer request cannot authorize a different office', async t => {
  const s = await privateDesk('open');
  t.after(s.call.end);
  await s.route('check');
  await s.call.send('Transfer me');
  s.heard('Actually I mean Navy SkillBridge');
  await s.route('check', 'service');
  s.ask('Try the service desk?');
  s.heard('Transfer me.');
  assert.equal((await s.route('transfer', 'service')).status, 'needs_confirmation');
  assert.equal(s.repeats(), 1);
  s.heard('Yes, please');
  assert.equal((await s.route('transfer', 'service')).status, 'simulated_pickup');
});

test('a reflected internship request cannot undo a host correction', async t => {
  const s = await privateDesk('away');
  t.after(s.call.end);
  await s.call.send('My host is unlisted and I need an off-cycle start.');
  await s.call.send('Actually my host is listed now.');
  s.heard('My host is unlisted and I need an off cycle start');
  await s.route('check', 'army');
  s.heard('Yes');
  const draft = await s.route('note', 'army');
  assert.equal(draft.status, 'drafted');
  assert.match(draft.suggested_question, /outside the normal cycle/);
  assert.doesNotMatch(draft.suggested_question, /listed/);
});

test('a rejected send cannot return as spoken permission', async t => {
  const s = await privateDesk('open');
  t.after(s.call.end);
  await s.route('check');
  s.sdk.sendUserMessage = () => Promise.reject(Error('fictional'));
  await assert.rejects(s.call.send('Yes'));
  s.heard('Yes');
  assert.equal((await s.route('transfer')).status, 'needs_confirmation');
});

test('a pending yes is superseded even if the next typed stop cannot be sent', async t => {
  const s = await privateDesk('open'), pending = deferred();
  t.after(s.call.end);
  await s.route('check');
  s.sdk.sendUserMessage = () => pending.promise;
  const sending = s.call.send('Yes');
  await assert.rejects(s.call.send('Stop'), /still being sent/);
  pending.resolve();
  await sending;
  s.heard('Yes');
  assert.equal((await s.route('transfer')).status, 'needs_confirmation');
});

test('a repeated spoken stop still cancels an active offer', async t => {
  const s = await privateDesk('open');
  t.after(s.call.end);
  await s.call.send('Stop');
  await s.route('check');
  s.heard('Yes');
  s.heard('Stop');
  assert.equal(s.desk.get().outcome, 'Declined');
  assert.equal((await s.route('transfer')).status, 'blocked');
});

test('a desk change while a typed yes is pending requires a new answer', async t => {
  const s = await privateDesk('open'), pending = deferred();
  t.after(s.call.end);
  await s.route('check');
  s.sdk.sendUserMessage = () => pending.promise;
  const sending = s.call.send('Yes');
  await s.route('check', 'service');
  pending.resolve();
  await sending;
  assert.equal((await s.route('transfer', 'service')).status, 'needs_confirmation');
});

test('a same-turn echo with different punctuation leaves the typed choice intact', async t => {
  const s = await privateDesk('open');
  t.after(s.call.end);
  await s.route('check');
  await s.call.send('Yes');
  s.heard('YES!');
  assert.equal(s.repeats(), 0);
  assert.equal((await s.route('transfer')).status, 'simulated_pickup');
});

test('a genuine voice repeat can confirm after the recent-message window', async t => {
  let clock = 0;
  const s = await privateDesk('open', { now: () => clock });
  t.after(s.call.end);
  await s.call.send('Yes');
  await s.route('check');
  s.ask('Should I try the transfer?');
  clock = 29999;
  s.heard('Yes');
  assert.equal((await s.route('transfer')).status, 'needs_confirmation');
  clock++;
  s.heard('Yes');
  assert.equal((await s.route('transfer')).status, 'simulated_pickup');
});

test('an old typed transfer cannot reopen a refusal', async t => {
  const s = await privateDesk('open');
  t.after(s.call.end);
  await s.route('check');
  await s.call.send('Transfer me');
  s.heard('No, stop');
  s.heard('Transfer me');
  assert.equal(s.desk.get().outcome, 'Declined');
  assert.equal((await s.route('check')).status, 'blocked');
});

test('switching from a service desk to Army requires both steps before a new offer', async t => {
  const s = await privateDesk('open');
  t.after(s.call.end);
  s.heard('Navy SkillBridge');
  assert.equal((await s.route('check', 'service')).status, 'available');
  s.heard('Yes');
  s.heard('I meant Army, not Navy');
  for (const topic of ['army', 'service']) {
    const denied = await s.route('check', topic);
    assert.equal(denied.status, 'blocked');
    assert.equal(denied.office, undefined);
  }
  s.heard('Yes');
  assert.equal((await s.route('check', 'army')).status, 'blocked');
  s.heard('Yes, both');
  assert.equal((await s.route('check', 'army')).status, 'available');
  assert.equal((await s.route('transfer', 'army')).status, 'needs_confirmation');
  s.heard('Yes');
  assert.equal((await s.route('transfer', 'army')).status, 'simulated_pickup');
});

test('a mixed live branch cannot be routed until the caller settles it', async t => {
  const s = await privateDesk('away');
  t.after(s.call.end);
  s.heard('Army or Navy SkillBridge');
  for (const topic of ['army', 'service']) {
    assert.equal((await s.route('check', topic)).status, 'blocked');
  }
  s.heard('Navy');
  assert.equal((await s.route('check', 'service')).status, 'unavailable');
  assert.equal((await s.route('note', 'service')).status, 'needs_confirmation');
  s.heard('Yes, draft it');
  const draft = await s.route('note', 'service');
  assert.equal(draft.status, 'drafted');
  assert.doesNotMatch(draft.suggested_question, /Army|CSP/);
});

test('reflected service and completion messages cannot restore obsolete routing', async t => {
  const s = await privateDesk('open');
  t.after(s.call.end);
  await s.call.send('Navy SkillBridge');
  await s.route('check', 'service');
  s.heard('Actually I am Army, both steps completed');
  await s.call.send('I completed both steps');
  assert.equal((await s.route('check', 'army')).status, 'available');
  s.heard('I missed the briefing.');
  s.heard('Navy SkillBridge');
  s.heard('I completed both steps.');
  for (const topic of ['army','service']) {
    for (const action of ['transfer','note','check']) {
      const result = await s.route(action, topic);
      assert.equal(result.status, 'blocked');
      assert.equal(result.next_step, undefined);
      assert.equal(result.office, undefined);
    }
  }
  assert.equal((await s.route('check', 'tap')).status, 'available');
  assert.equal((await s.route('transfer', 'tap')).status, 'needs_confirmation');
});

test('an error disconnect cancels an unacknowledged send without retrying it', async () => {
  const r = rig(), stalled = deferred();
  const call = await r.start();
  r.sdk.sendUserMessage = text => { r.messages.push(text); return stalled.promise; };
  const pending = call.send('Yes');
  r.options.onDisconnect({reason:'error', message:'fictional provider detail'});
  const settled = await Promise.race([pending.then(() => true), new Promise(resolve => setImmediate(() => resolve(false)))]);
  stalled.reject(Error('late delivery failure'));
  await pending.catch(() => {});
  assert.equal(settled, true);
  assert.deepEqual(r.ends, ['error']);
  assert.deepEqual(r.lines, []);
  assert.deepEqual(r.messages, ['Yes']);
  assert.equal(r.requests.length, 1);
  assert.equal(r.stops, 0);
});

test('a stalled send ends the call once, never sends twice and allows an explicit fresh start', async () => {
  const r = rig({sendTimeoutMs: 10}), stalled = deferred();
  const call = await r.start();
  const old = r.options;
  r.sdk.sendUserMessage = text => { r.messages.push(text); return stalled.promise; };
  const pending = call.send('Yes');
  const deadline = setTimeout(() => stalled.resolve(), 250);
  try {
    await pending;
    assert.deepEqual(r.ends, ['error']);
    assert.equal(r.stops, 1);
    assert.deepEqual(r.lines, []);
    assert.equal(r.requests.length, 1);
    const next = await r.start();
    stalled.resolve();
    old.onMessage(user('Yes'));
    old.onError();
    old.onDisconnect();
    old.onModeChange({mode:'speaking'});
    assert.equal(JSON.parse(await old.clientTools.routeDesk(check)).status, 'unavailable');
    assert.deepEqual(r.lines, []);
    assert.deepEqual(r.messages, ['Yes']);
    assert.equal(r.requests.length, 2);
    assert.equal(r.statuses.at(-1), 'Connecting');
    await next.end();
    assert.deepEqual(r.ends, ['error','ended']);
  } finally {
    clearTimeout(deadline);
    stalled.resolve();
    await call.end();
  }
});

test('consent expires synchronously even if SDK teardown is still pending', async () => {
  const r = rig(), cleanup = deferred();
  r.sdk.endSession = () => cleanup.promise;
  let allowed = true;
  const call = await r.start(undefined, { revokeConsent() { allowed = false; } });
  const closing = call.end();
  const duringShutdown = allowed;
  cleanup.resolve();
  await closing;
  assert.equal(duringShutdown, false);
});

test('a broken closing indicator cannot prevent SDK cleanup or block a fresh call', async () => {
  const r = rig();
  const call = await r.start(undefined, {
    onStatus(value) { if (value !== 'Connecting') throw Error('detached display'); },
    revokeConsent() { throw Error('detached desk'); }
  });
  await call.end();
  assert.equal(r.stops, 1);
  assert.deepEqual(r.ends, ['ended']);
  await (await r.start()).end();
  assert.equal(r.stops, 2);
});

for (const [status, code] of [[429, 'SIGNING_BUSY'], [504, 'SIGNING_TIMEOUT'], [502, 'SIGNING_FAILED']]) {
  test('private start handles HTTP ' + status + ' without exposing the response or retrying', async () => {
    let attempts = 0, reads = 0;
    const r = rig({ request: async () => {
      if (++attempts > 1) return { ok: true, json: async () => ({ signedUrl }) };
      return { ok: false, status, json() { reads++; return { signedUrl }; } };
    } });
    await assert.rejects(r.start(), error => {
      assert.equal(error.code, code);
      assert.doesNotMatch(error.message, /fictional|signature|wss:/);
      return true;
    });
    assert.equal(reads, 0);
    assert.equal(attempts, 1);
    assert.equal(r.options, undefined);
    await (await r.start()).end();
    assert.equal(attempts, 2);
  });
}

for (const [text, target] of [
  ['I represent an employer looking to host a soldier.', 'employer'],
  ['Our company already applied to host a Navy intern.', 'status'],
  ['We have not submitted an application yet.', 'employer'],
  ['We already submitted.', 'status']
]) {
  test('an explicit employer correction blocks stale participant checks — ' + text, async t => {
    const s = await privateDesk('open');
    t.after(s.call.end);
    s.heard('Army internship with an unlisted host and off-cycle dates. Both steps completed.');
    await s.route('check','army');
    s.heard('Yes');
    s.heard(text);
    assert.equal(s.desk.get().topic, null);
    for (const obsolete of ['army','service','tap', target === 'employer' ? 'status' : 'employer']) {
      const result = await s.route('check', obsolete);
      assert.equal(result.status,'blocked');
      assert.equal(result.office,undefined);
      assert.equal(result.next_step,undefined);
    }
    assert.equal((await s.route('check',target)).status,'available');
    assert.equal((await s.route('transfer',target)).status,'needs_confirmation');
    s.heard('Draft a question instead');
    const draft = await s.route('note',target);
    assert.equal(draft.status, 'drafted');
    assert.equal(draft.suggested_question, globalThis.RelayDesk.topics[target].ask);
  });
}

test('live host clarification and a later personal internship use different desks', async t => {
  const s = await privateDesk('open');
  t.after(s.call.end);
  s.heard('I am an employer.');
  for (const topic of ['army','service','employer','status']) {
    assert.equal((await s.route('check',topic)).status,'blocked');
  }
  s.heard('Already submitted');
  assert.equal((await s.route('check','status')).status,'available');
  s.heard('Yes');
  s.heard('I’m looking for an internship myself, not calling for a company.');
  assert.equal(s.desk.get().topic, null);
  for (const topic of ['status','employer','army','service']) {
    assert.equal((await s.route('check',topic)).status,'blocked');
  }
  s.heard('Army');
  assert.equal((await s.route('check','army')).status,'blocked');
  s.heard('Yes, both');
  assert.equal((await s.route('check','army')).status,'available');
  assert.equal((await s.route('transfer','army')).status,'needs_confirmation');
  s.heard('Draft a question instead');
  assert.equal((await s.route('note','army')).suggested_question,globalThis.RelayDesk.topics.army.ask);
});

test('a redacted live correction cannot create a fallback for an obsolete office', async t => {
  const s = await privateDesk('open');
  t.after(s.call.end);
  await s.route('check','army');
  s.heard('Yes');
  s.heard('Actually I meant Navy. indigo@example.invalid');
  s.heard('Yes');
  for (const topic of ['army','service','employer','tap','status']) {
    for (const action of ['check','transfer','note']) {
      const result = await s.route(action,topic);
      assert.equal(result.status,'blocked');
      assert.doesNotMatch(JSON.stringify(result), /indigo|example|Navy|Army|next_step|office/i);
    }
  }
  s.desk.endSession();
  assert.equal(s.desk.draftLocally(),false);
  assert.equal(s.desk.get().topic,null);
});

test('a participant cannot be steered back to a host by a delayed typed role echo', async t => {
  const s = await privateDesk('open');
  t.after(s.call.end);
  await s.call.send('Our company wants to host an intern');
  await s.route('check','employer');
  s.heard('I want to do SkillBridge myself');
  assert.equal(s.desk.get().topic,null);
  s.heard('Navy');
  await s.route('check','service');
  s.heard('Our company wants to host an intern.');
  assert.equal(s.repeats(),1);
  assert.equal((await s.route('check','employer')).status,'blocked');
  assert.equal((await s.route('transfer','service')).status,'needs_confirmation');
});

for (const [old, request] of [
  ['army', 'No, I am the employer and I want to host a member'],
  ['employer', 'No, I am a service member looking for my own internship'],
  ['status', 'No, we have not applied yet']
]) {
  test('a refusal combined with a role change does not keep ' + old + ' directions', async t => {
    const s = await privateDesk('open');
    t.after(s.call.end);
    await s.route('check',old);
    s.heard(request);
    assert.equal(s.desk.get().topic,null);
    assert.equal(s.desk.get().outcome,'Declined');
    s.heard('Yes');
    assert.equal((await s.route('check',old)).status,'blocked');
    assert.equal((await s.route('transfer',old)).status,'blocked');
  });
}

for (const text of [
  'I am now applying for a SkillBridge internship, not hosting one.',
  'We are not an employer. I need to find an internship.',
  'I want a placement for myself.',
  'Actually, I need transition counseling.'
]) {
  test('a different member request clears both employer desks — ' + text, async t => {
    const s = await privateDesk('open');
    t.after(s.call.end);
    s.heard('We want to host an intern');
    await s.route('check','employer');
    s.heard('Yes');
    s.heard(text);
    assert.equal(s.desk.get().topic, null);
    for (const topic of ['employer','status']) {
      assert.equal((await s.route('check',topic)).status,'blocked');
    }
    if (text.includes('counseling')) {
      assert.equal((await s.route('check','tap')).status,'available');
      assert.equal((await s.route('transfer','tap')).status,'needs_confirmation');
    } else {
      s.heard('Navy');
      assert.equal((await s.route('check','service')).status,'available');
      assert.equal((await s.route('transfer','service')).status,'needs_confirmation');
    }
  });
}

test('redacted link requests need a new service and cannot turn into a transfer', async t => {
  const s = await privateDesk('open');
  t.after(s.call.end);
  await s.route('check','army');
  s.heard('Actually Navy. Just the official link. fictional@example.invalid');
  s.heard('Yes');
  assert.equal((await s.route('check','army')).status,'blocked');
  s.heard('Navy');
  assert.equal((await s.route('check','service')).status,'guidance_only');
  assert.equal((await s.route('transfer','service')).status,'blocked');
  assert.equal((await s.route('note','service')).status,'blocked');
});

test('an ambiguous internship after a redacted correction cannot unlock a stale destination', async t => {
  const s = await privateDesk('open');
  t.after(s.call.end);
  await s.route('check','army');
  s.heard('Actually I represent an employer, fictional@example.invalid');
  s.heard('SkillBridge');
  for (const topic of ['army','service','employer','status','tap']) {
    assert.equal((await s.route('check',topic)).status,'blocked');
  }
  s.heard('We want to host a service member.');
  assert.equal((await s.route('check','employer')).status,'available');
  assert.equal((await s.route('transfer','employer')).status,'needs_confirmation');
});

test('a member can finish TAP and move to the Army desk without losing corrected dates', async t => {
  const s = await privateDesk('away');
  t.after(s.call.end);
  s.heard('Army internship. My host is unlisted and I need to start off cycle.');
  await s.route('check','army');
  s.heard('I still need transition counseling.');
  assert.equal((await s.route('check','army')).status,'blocked');
  assert.equal((await s.route('check','tap')).status,'unavailable');
  s.heard('I have now completed both steps.');
  assert.equal((await s.route('check','army')).status,'unavailable');
  s.heard('Yes');
  const result = await s.route('note','army');
  assert.match(result.suggested_question, /isn’t listed.*outside the normal cycle/);
});
