// Smoke-test the scripts in the exact download. This tiny DOM double covers
// control flow, not browser layout, accessibility APIs or microphone support.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';

const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
const markup = html.split('<script>')[0];
const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), m => m[1]);

class Element {
  children = [];
  dataset = {};
  classList = { toggle() {}, remove() {}, add() {} };
  textContent = '';
  value = '';
  get firstElementChild() { return this.children[0]; }
  append(...items) {
    for (const item of items) if (typeof item === 'object') item.parentNode = this;
    this.children.push(...items);
  }
  replaceChildren(...items) {
    for (const child of this.children) if (typeof child === 'object') child.parentNode = null;
    this.children = [];
    this.append(...items);
  }
  setAttribute(key, value) { this[key] = value; }
  removeAttribute(key) { delete this[key]; }
  getContext() { return {}; }
  focus() { this.focusCount = (this.focusCount || 0) + 1; }
  scrollIntoView() { this.scrollCount = (this.scrollCount || 0) + 1; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  querySelector(tag) {
    assert.ok(this.innerHTML.includes('<' + tag + '>'));
    return this[tag] ??= new Element();
  }
  click() {
    assert.ok(!this.disabled && !this.hidden, 'control unavailable');
    return this.onclick?.();
  }
}

function page(startLive, browser = {}) {
  const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  const ui = Object.fromEntries(ids.map(id => [id, new Element()]));
  ui.caller.maxLength = Number(markup.match(/id="caller"[^>]*maxlength="(\d+)"/)[1]);
  ui.toInput = new Element();
  if (startLive) ui.confirmLive = new Element();
  const sources = new Element();
  sources.dataset.show = 'sources';
  const events = new Map();
  const delays = [];
  const output = {};
  const document = {
    getElementById(id) {
      assert.ok(Object.hasOwn(ui, id), 'Missing element ' + id);
      return ui[id];
    },
    createElement: tag => {
      const el = new Element();
      if (tag === 'a' && !output.unsupported) el.download = '';
      if (tag === 'a') el.onclick = () => {
        if (output.failClick) throw Error('fictional device detail');
        if (output.silent) return;
        output.filename = el.download;
      };
      return el;
    },
    createTextNode: text => ({ textContent: text }),
    querySelectorAll(selector) {
      if (selector === '[data-show]') return [sources];
      if (selector === '[data-condition]') return ui.conditions.children;
      if (selector === '#cards button') return ui.cards.children;
      return [];
    }
  };
  const context = createContext({
    document, AbortController, startLive, ...browser,
    location: startLive ? { hostname: '127.0.0.1', protocol: 'http:', pathname: '/' }
      : { hostname: '', protocol: 'file:', pathname: '/index.html' },
    window: { ...browser, addEventListener(name, fn) { events.set(name, fn); } },
    navigator: { clipboard: { async writeText(text) { output.copied = text; } } },
    matchMedia: () => ({ matches: true }), requestAnimationFrame() {},
    setTimeout(fn) { delays.push(fn); return fn; },
    clearTimeout(fn) {
      const i = delays.indexOf(fn);
      if (i >= 0) delays.splice(i, 1);
    },
    setInterval: () => 1, clearInterval() {},
    Blob, URL: {
      createObjectURL(blob) {
        if (output.failURL) throw Error('fictional browser detail');
        output.blob = blob;
        return 'blob:local';
      },
      revokeObjectURL(url) { output.revoked = url; }
    }
  });
  for (const source of scripts) {
    // In the simulated local server only, supply an offline module instead
    // of importing a browser bundle or requesting microphone access.
    const code = startLive ? source.replace("import('/live.js')", "Promise.resolve({startLive: globalThis.startLive})") : source;
    runInContext(code, context, { timeout: 1500 });
  }
  const transcript = () => ui.lines.children.map(item => item.children[1].textContent);
  const answer = label => {
    const chip = ui.answers.children.find(button => button.textContent === label);
    assert.ok(chip, 'No suggested reply for ' + label);
    chip.click();
  };
  const edit = text => {
    ui.caller.value = text;
    ui.caller.oninput?.();
  };
  const type = text => {
    edit(text);
    ui.say.onsubmit({ preventDefault() {} });
  };
  const tick = async () => {
    assert.ok(delays.length, 'expected a pending timer');
    delays.shift()();
    await new Promise(resolve => setImmediate(resolve));
  };
  return { ui, events, sources, answer, edit, type, transcript, output, tick, clipboard: context.navigator.clipboard, document, window: context.window };
}

test('the portable demo compares four outcomes without changing the caller until selection', () => {
  for (const [i, expected] of ['Question ready', 'Simulated pickup', 'Question ready', 'Check unavailable'].entries()) {
    const { ui, transcript } = page();
    ui.compare.click();
    assert.equal(ui.modal.open, true);
    assert.equal(transcript().length, 1);
    const cards = ui.dialogText.children.at(-1).children;
    assert.equal(cards.length, 4);
    assert.equal(cards[i].strong.textContent, expected);
    cards[i].click();
    assert.equal(ui.modal.open, false);
    assert.equal(ui.result.textContent, expected);
    assert.equal(transcript().length, [9, 7, 7, 5][i]);
    assert.equal(ui.copy.hidden, expected !== 'Question ready');
  }
});

test('skip during a caller turn never repeats the caller or the transfer', async () => {
  const { ui, tick, transcript } = page();
  const playback = ui.play.click();
  await tick(); // end of greeting
  await tick(); // first caller starts
  assert.equal(transcript().length, 2);
  ui.skip.click();
  const complete = transcript();
  assert.equal(complete.length, 9);
  assert.equal(ui.result.textContent, 'Question ready');
  await tick();
  await playback;
  assert.deepEqual(transcript(), complete);
});

test('a stopped sample cannot write over a fresh conversation', async () => {
  const { ui, tick, transcript, type } = page();
  const playback = ui.play.click();
  ui.play.click();
  type('Navy SkillBridge');
  await tick();
  await playback;
  assert.equal(transcript().length, 3);
  assert.equal(ui.route.textContent, 'SkillBridge member support');
});

test('an explicit draft bypasses transfer and copies only the question', async () => {
  const { ui, answer, output } = page();
  ui.conditions.children.find(item => item.dataset.condition === 'open').click();
  ui.cards.children[0].click();
  answer('Yes, both');
  answer('Draft a question instead');
  await ui.copy.click();
  assert.equal(output.copied, ui.take.textContent);
  assert.match(output.copied, /listed on SkillBridge.*outside the normal cycle/);
  assert.equal(ui.result.textContent, 'Question ready');
  assert.equal(ui.caller.disabled, true);
  ui.conditions.children.find(item => item.dataset.condition === 'offline').click();
  ui.export.click();
  const record = await output.blob.text();
  assert.match(record, /Available/);
  assert.match(record, /Transfer declined/);
  assert.doesNotMatch(record, /Pickup confirmed|Status offline/);
  ui.reset.click();
  assert.equal(ui.take.textContent, '');
  assert.equal(ui.copy.hidden, true);
  assert.equal(ui.caller.disabled, false);
});

test('a refused handoff stays closed even if a stray reply arrives', () => {
  const { ui, type, answer, transcript } = page();
  type('I need transition counseling');
  answer('No, thanks');
  const before = transcript();
  type('Yes');
  assert.deepEqual(transcript(), before);
  assert.equal(ui.result.textContent, 'Declined');
});

test('private UI asks about a reflected answer and recovers a failed typed reply', async () => {
  const { createLiveClient } = await import('./live.js');
  let sdk;
  const startLive = createLiveClient({
    canUseMic: () => true,
    request: async () => ({
      ok: true, json: async () => ({ signedUrl: 'wss://api.elevenlabs.io/test?signature=fictional' })
    }),
    loadSDK: async () => ({ Conversation: { startSession(options) {
      sdk = options;
      return {
        endSession() {},
        async sendUserMessage(message) {
          if (message === 'Test failure') throw Error('fictional');
        }
      };
    } } })
  });
  const { ui, type, transcript } = page(startLive);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const route = async action => JSON.parse(await sdk.clientTools.routeDesk({ topic: 'tap', action })).status;
  await ui.live.click();
  ui.confirmLive.click();
  await settle();
  assert.equal(ui.caller.disabled, false);
  assert.equal(await route('check'), 'available');
  type('Yes');
  await settle();
  assert.equal(await route('transfer'), 'stopped');
  sdk.onMessage({ source: 'ai', message: 'Would you like a draft?' });
  sdk.onMessage({ source: 'user', message: 'YES!' });
  assert.equal(await route('note'), 'needs_confirmation');
  assert.match(ui.help.textContent, /matched a recent typed reply/);
  assert.deepEqual(transcript(), ['Yes', 'Would you like a draft?']);
  assert.equal(ui.take.textContent, '');
  type('Yes');
  await settle();
  assert.equal(await route('note'), 'drafted');
  assert.equal(ui.handoff.hidden, false);
  assert.equal(ui.say.hidden, false);
  assert.equal(ui.handoffTitle.focusCount, undefined);
  assert.equal(ui.handoff.scrollCount, undefined);
  assert.doesNotMatch(ui.help.textContent, /matched a recent/);
  assert.ok(ui.take.textContent);
  type('Test failure');
  await settle();
  assert.equal(ui.caller.value, 'Test failure');
  type('Test failure');
  ui.caller.value = 'Newer text';
  await settle();
  assert.equal(ui.caller.value, 'Newer text');
  await ui.live.click();
  ui.reset.click();
  assert.equal(ui.caller.value, '');
  assert.equal(ui.take.textContent, '');
});

test('a correction after missed pickup updates the visible guidance, clipboard and download', async () => {
  const { ui, type, answer, output } = page();
  ui.cards.children[0].click();
  answer('Yes, both');
  answer('Yes, transfer me');
  type('The host is unlisted. Actually I checked and it is listed. I still need to start off cycle.');
  assert.equal(ui.result.textContent, 'Transfer stopped');
  assert.equal(ui.copy.hidden, true);
  answer('Yes, draft it');
  await ui.copy.click();
  ui.export.click();
  const report = await output.blob.text();
  assert.match(ui.tip.textContent, /off-cycle/);
  assert.ok(report.includes('Next step    ' + ui.tip.textContent));
  assert.match(output.copied, /outside the normal cycle/);
  assert.ok(report.includes(output.copied));
  assert.doesNotMatch(report, /isn’t listed|Pickup confirmed|I checked/);
});

function draft(page) {
  page.ui.cards.children[0].click();
  page.answer('Yes, both');
  page.answer('Draft a question instead');
}

test('portable result precedes simulation controls and has one copyable question', () => {
  const positions = ['lines', 'handoff', 'take', 'copy', 'guidance', 'answers', 'say', 'conditions']
    .map(id => markup.indexOf('id="' + id + '"'));
  assert.ok(positions.every((p, i) => p >= 0 && (!i || positions[i - 1] < p)));
  assert.match(markup, /id="handoff" aria-labelledby="handoffTitle" hidden/);
  assert.match(markup, /id="handoffTitle" tabindex="-1"/);
  assert.match(markup, /id="caller" enterkeyhint="send"/);
});

test('a finished draft is reachable before New call and resets without stale controls', async () => {
  const p = page(), { ui } = p;
  assert.equal(ui.handoff.hidden, true);
  ui.cards.children[0].click();
  p.answer('Yes, both');
  const url = ui.next.href;
  assert.match(url, /^https:\/\/home\.army\.mil\//);
  assert.equal(ui.handoff.hidden, true);
  assert.equal(ui.guidance.href, undefined);
  p.answer('Draft a question instead');
  assert.equal(ui.handoff.hidden, false);
  assert.equal(ui.handoffTitle.textContent, 'Your question');
  assert.equal(ui.handoffOffice.textContent, ui.route.textContent);
  assert.equal(ui.handoffTitle.focusCount, 1);
  assert.equal(ui.handoff.scrollCount, 1);
  assert.equal(ui.guidance.href, url);
  assert.equal(ui.next.hidden, true);
  assert.equal(ui.say.hidden, true);
  await ui.copy.click();
  assert.equal(ui.copied.textContent, 'Question copied.');
  ui.sound.click();
  assert.equal(ui.handoff.scrollCount, 1);
  p.answer('New call');
  assert.equal(ui.handoff.hidden, true);
  assert.equal(ui.guidance.href, undefined);
  assert.equal(ui.say.hidden, false);
  for (const id of ['handoffTitle','handoffOffice','handoffStep','take','copied']) {
    assert.equal(ui[id].textContent, '');
  }
});

test('declined, offline and successful transfers give guidance without inventing a draft', () => {
  for (const [mode, reply, outcome] of [
    ['open','No, thanks','Declined'], ['offline',null,'Check unavailable'],
    ['open','Yes, transfer me','Simulated pickup']
  ]) {
    const { ui, type, answer } = page();
    ui.conditions.children.find(item => item.dataset.condition === mode).click();
    type('I need transition counseling');
    if (reply) answer(reply);
    assert.equal(ui.result.textContent, outcome);
    assert.equal(ui.handoff.hidden, false);
    assert.equal(ui.handoffTitle.textContent, 'Your next step');
    assert.match(ui.handoffStep.textContent, /initial counseling/);
    assert.match(ui.guidance.href, /^https:\/\/installations\.militaryonesource\.mil\//);
    assert.equal(ui.copy.hidden, true);
    assert.equal(ui.take.textContent, '');
    assert.equal(ui.handoffTitle.focusCount, 1);
  }
});

test('comparison selection reveals the result without scrolling back to the transcript', () => {
  const { ui } = page();
  ui.compare.click();
  ui.dialogText.children.at(-1).children[0].click();
  assert.equal(ui.handoff.scrollCount, 1);
  assert.equal(ui.lines.scrollCount, undefined);
  assert.equal(ui.handoffTitle.focusCount, 1);
});

test('clipboard denial selects only the question and gives truthful instructions', async () => {
  const p = page();
  draft(p);
  p.clipboard.writeText = async () => { throw Error('denied'); };
  let selected;
  p.document.createRange = () => ({ selectNodeContents(node) { selected = node; } });
  p.window.getSelection = () => ({
    removeAllRanges() {}, addRange() {}, toString() { return selected.textContent; }
  });
  await p.ui.copy.click();
  assert.equal(selected, p.ui.take);
  assert.match(p.ui.copied.textContent, /highlighted/);
  p.window.getSelection = () => null;
  await p.ui.copy.click();
  assert.match(p.ui.copied.textContent, /Select the question/);
  assert.doesNotMatch(p.ui.copied.textContent, /highlighted|copied/);
});

test('a delayed clipboard result cannot label a later call with the identical draft', async () => {
  const p = page();
  draft(p);
  let finish;
  p.clipboard.writeText = () => new Promise(resolve => { finish = resolve; });
  const copying = p.ui.copy.click();
  p.ui.reset.click();
  draft(p);
  finish();
  await copying;
  assert.equal(p.ui.copied.textContent, '');
});

test('an older failed copy cannot overwrite a more recent success', async () => {
  const p = page();
  draft(p);
  let reject;
  p.clipboard.writeText = () => new Promise((_, fail) => { reject = fail; });
  const first = p.ui.copy.click();
  p.clipboard.writeText = async () => {};
  await p.ui.copy.click();
  reject(Error('denied'));
  await first;
  assert.equal(p.ui.copied.textContent, 'Question copied.');
});

test('switching service updates the displayed destination, contact and final question', async () => {
  const { ui, type, answer, output } = page();
  ui.cards.children[0].click();
  answer('Yes, both');
  assert.match(ui.next.href, /home\.army\.mil/);
  type('I meant Navy. What is the phone number?');
  assert.equal(ui.route.textContent, 'SkillBridge member support');
  assert.match(ui.next.href, /skillbridge\.mil\/contacts/);
  assert.equal(ui.copy.hidden, true);
  answer('Draft a question instead');
  await ui.copy.click();
  assert.match(ui.guidance.href, /skillbridge\.mil\/contacts/);
  assert.doesNotMatch(output.copied, /Army|host|cycle/);
  ui.export.click();
  assert.doesNotMatch(await output.blob.text(), /Army|home\.army\.mil|Pickup confirmed/);
});

test('an unsupported request alongside a correction cannot leave an old transfer active', () => {
  for (const [line, office] of [
    ['I missed my PSB. Can you call me back?', 'Installation TAP office'],
    ['Actually Navy. Email it.', 'SkillBridge member support']
  ]) {
    const { ui, type, answer } = page();
    ui.cards.children[0].click();
    answer('Yes, both');
    type(line);
    type('Yes');
    assert.equal(ui.handoff.hidden, false);
    assert.equal(ui.result.textContent, 'No transfer attempted');
    assert.equal(ui.handoffOffice.textContent, office);
    assert.equal(ui.copy.hidden, true);
    assert.ok(!ui.trace.children.some(item => item.children.at(-1).textContent === 'Pickup confirmed'));
  }
});

test('the source directory contains the reviewed external destinations and no dialing links', () => {
  const {ui, sources} = page();
  sources.click();
  const content = ui.dialogText.innerHTML;
  assert.match(content, /December 18, 2026/);
  assert.match(content, /<details><summary>.*number<\/summary><p>1-800-325-4715<\/p><\/details>/);
  assert.doesNotMatch(content, /tel:|mailto:|javascript:|<form|<iframe/i);
  const links = Array.from(content.matchAll(/<a rel="noopener noreferrer" target="_blank" href="([^"]+)"/g), x => x[1]);
  assert.deepEqual(links, [
    'https://installations.militaryonesource.mil/search?program-service=22',
    'https://home.army.mil/imcom/customers/career-skills-program/soldier',
    'https://www.skillbridge.mil/contacts',
    'https://www.skillbridge.mil/locations',
    'https://www.skillbridge.mil/static/docs/SkillBridge_Website_Mil_Members_DIB_Notice_20260603.pdf'
  ]);
  assert.match(content, /DIB mission icon/);
  assert.equal(ui.handoff.hidden, true);
});

for (const [message, destination, navigation] of [
  ['Transition counseling', 'installations.militaryonesource.mil', 'installation name'],
  ['Army internship. Both steps completed.', 'home.army.mil', 'Virtual Center'],
  ['Navy SkillBridge', 'www.skillbridge.mil', 'Service Member'],
  ['We want to host an intern', 'www.skillbridge.mil', 'Interested Employer'],
  ['Our company already applied to host an intern', 'www.skillbridge.mil', 'Status of an Existing Application']
]) {
  test('link and saved directions agree for ' + navigation, async () => {
    const {ui, answer, type, output} = page();
    type(message + '. Fictional Sunstone.');
    answer('Just the official link');
    assert.equal(ui.result.textContent, 'Guidance only');
    assert.equal(new URL(ui.guidance.href).hostname, destination);
    assert.ok(ui.onPage.textContent.includes(navigation));
    assert.equal(ui.take.textContent, '');
    assert.equal(ui.copy.hidden, true);
    assert.equal(output.copied, undefined);
    ui.export.click();
    const record = await output.blob.text();
    assert.ok(record.includes(ui.guidance.href));
    assert.ok(record.includes(ui.onPage.textContent));
    ui.saveSteps.click();
    const steps = await output.blob.text();
    assert.ok(steps.includes(ui.handoffOffice.textContent));
    assert.ok(steps.includes(ui.handoffStep.textContent));
    assert.ok(steps.includes(ui.guidance.href));
    assert.ok(steps.includes(ui.onPage.textContent));
    assert.doesNotMatch(steps, /Sunstone|Question to ask|Routing events|Caller agreed|Pickup confirmed/);
    assert.match(record, /Guidance only/);
    assert.match(record, /Official guidance shown/);
    assert.match(record, /December 18, 2026/);
    assert.doesNotMatch(record, /Sunstone|Caller agreed|Pickup confirmed|Question prepared locally/);
    assert.equal(ui.exportRecovery.hidden, true);
    await ui.exportCopy.onclick(); // Even a stale tap must be inert.
    assert.equal(output.copied, undefined);
    await ui.saveCopy.click();
    assert.equal(output.copied, steps);
    assert.equal(ui.take.textContent, '');
    assert.equal(ui.copy.hidden, true);
    assert.equal(ui.result.textContent, 'Guidance only');
    ui.reset.click();
    assert.equal(ui.onPage.textContent, '');
    assert.equal(ui.guidance.href, undefined);
  });
}

test('only a requested Army phone response displays the actual number', () => {
  const {ui, type, answer, transcript} = page();
  type('Army internship');
  answer('Yes, both');
  assert.doesNotMatch(transcript().join(' '), /1-800/);
  type('What is the phone number?');
  assert.equal(transcript().at(-1), 'Army CSP Virtual Center · 1-800-325-4715');
  assert.equal(ui.copy.hidden, true);
  type('Actually Navy, just the link');
  assert.match(ui.onPage.textContent, /Service Member/);
  assert.doesNotMatch(ui.onPage.textContent + ui.handoffStep.textContent, /Army|1-800/);
});

// The signing endpoint, transport and input are all simulated.
async function recoveryPage(deliver, hangup) {
  const { createLiveClient } = await import('./live.js');
  const calls = [], messages = [];
  let signed = 0, stops = 0;
  const start = createLiveClient({
    canUseMic: () => true,
    request: async () => {
      signed++;
      return { ok: true, json: async () => ({ signedUrl: 'wss://api.elevenlabs.io/test?signature=fictional' }) };
    },
    loadSDK: async () => ({ Conversation: { startSession(options) {
      calls.push(options);
      return { endSession() { stops++; return hangup?.(); }, sendUserMessage(text) { messages.push(text); return deliver?.(text); } };
    } } })
  });
  const p = page(start);
  async function connect() {
    await p.ui.live.click();
    assert.equal(p.ui.modal.open, true);
    assert.equal(signed, calls.length);
    p.ui.confirmLive.click();
    await new Promise(resolve => setImmediate(resolve));
    return calls.at(-1);
  }
  const route = async (sdk, action, topic = 'army') =>
    JSON.parse(await sdk.clientTools.routeDesk({ topic, action })).status;
  return { ...p, connect, route, messages, signed: () => signed, stops: () => stops };
}

for (const reason of ['error', 'remote', 'local']) {
  test('unresolved live offer can become an explicit offline draft after ' + reason, async () => {
    const p = await recoveryPage();
    const { ui, route, output } = p;
    const sdk = await p.connect();
    sdk.onMessage({source:'user', message:'Fictional Violet. Army internship. Both steps done. Unlisted host and off cycle.'});
    assert.equal(await route(sdk, 'check'), 'available');
    sdk.onMessage({source:'user', message:'Yes'});
    p.edit('Unsubmitted fictional text');
    p.edit(''); // Deliberately discard the edit before disconnecting.
    assert.equal(ui.localDraft.hidden, true);
    if (reason === 'error') await sdk.onError('private provider detail');
    if (reason === 'remote') await sdk.onDisconnect();
    if (reason === 'local') await ui.live.click();
    assert.equal(ui.result.textContent, 'Session ended');
    assert.equal(ui.caller.value, '');
    assert.equal(ui.say.hidden, true);
    assert.equal(ui.copy.hidden, true);
    assert.equal(ui.localDraft.hidden, false);
    assert.equal(ui.handoff.hidden, false);
    assert.match(ui.guidance.href, /home\.army\.mil/);
    assert.doesNotMatch(ui.tip.textContent, /waiting for permission/i);
    assert.match(ui.help.textContent, /No reconnection/);
    assert.equal(ui.handoffTitle.focusCount, undefined);
    assert.equal(await route(sdk, 'transfer'), 'unavailable');
    assert.equal(ui.take.textContent, '');
    ui.export.click();
    const first = await output.blob.text();
    assert.match(first, /Session ended/);
    assert.doesNotMatch(first, /Violet|Unsubmitted|Pickup confirmed|Question prepared locally/);
    ui.localDraft.click();
    assert.equal(ui.localDraft.hidden, true);
    assert.equal(ui.copy.hidden, false);
    assert.equal(ui.handoffTitle.focusCount, 1);
    await ui.copy.click();
    assert.match(output.copied, /isn’t listed.*outside the normal cycle/);
    ui.export.click();
    const report = await output.blob.text();
    assert.ok(report.includes(output.copied));
    assert.match(report, /Live session ended.*Question prepared locally/s);
    assert.doesNotMatch(report, /Violet|Unsubmitted|private provider|Pickup confirmed/);
    assert.equal(p.signed(), 1);
    assert.deepEqual(p.messages, []);
  });
}

test('a dropped session keeps the completed draft available and a fresh session starts empty', async () => {
  const p = await recoveryPage();
  const {ui, route} = p;
  const first = await p.connect();
  await route(first, 'check', 'tap');
  first.onMessage({source:'user',message:'Draft a question instead'});
  assert.equal(await route(first, 'note', 'tap'), 'drafted');
  const question = ui.take.textContent;
  await first.onDisconnect({reason:'error'});
  assert.equal(ui.state.textContent, 'Connection lost');
  assert.equal(ui.result.textContent, 'Question ready');
  assert.equal(ui.take.textContent, question);
  assert.equal(ui.localDraft.hidden, true);
  await ui.copy.click();
  assert.equal(p.output.copied, question);
  const second = await p.connect();
  assert.equal(p.signed(), 2);
  first.onMessage({source:'user',message:'Yes'});
  first.onError();
  assert.equal(await route(first, 'transfer', 'tap'), 'unavailable');
  assert.equal(ui.handoff.hidden, true);
  assert.equal(ui.take.textContent, '');
  assert.deepEqual(p.transcript(), []);
  assert.equal(await route(second, 'check', 'tap'), 'available');
  assert.equal(await route(second, 'transfer', 'tap'), 'needs_confirmation');
  await ui.live.click();
});

test('an interrupted call with no confirmed office never suggests an invented destination', async () => {
  const p = await recoveryPage();
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  sdk.onMessage({source:'user',message:'Actually, I am Navy'});
  await sdk.onError();
  assert.equal(p.ui.route.textContent, 'No office selected');
  assert.equal(p.ui.localDraft.hidden, true);
  assert.equal(p.ui.guidance.href, undefined);
  assert.equal(p.ui.handoff.hidden, true);
  p.ui.reset.click();
  assert.equal(p.ui.say.hidden, false);
  assert.equal(p.ui.caller.disabled, false);
  assert.equal(p.signed(), 1);
});

test('restoring a previously hidden page starts local practice without resuming the live call', async () => {
  const p = await recoveryPage();
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  sdk.onMessage({source:'user',message:'Yes'});
  p.events.get('pagehide')({});
  p.events.get('pageshow')({persisted:true});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await p.route(sdk, 'transfer'), 'unavailable');
  assert.match(p.ui.mode.textContent, /Local demo/);
  assert.equal(p.ui.localDraft.hidden, true);
  assert.equal(p.ui.caller.disabled, false);
  assert.equal(p.ui.handoff.hidden, true);
  assert.equal(p.signed(), 1);
});

test('a disconnected send with a possible service correction never offers the old office', async () => {
  const { createLiveClient } = await import('./live.js');
  let sdk, resolve;
  const waiting = new Promise(done => { resolve = done; });
  const start = createLiveClient({
    canUseMic: () => true,
    request: async () => ({ok:true, json:async () => ({signedUrl:'wss://api.elevenlabs.io/test?signature=fictional'})}),
    loadSDK: async () => ({Conversation:{startSession(options) {
      sdk = options;
      return { endSession() {}, sendUserMessage() { return waiting; } };
    }}})
  });
  const {ui, type, output} = page(start);
  await ui.live.click();
  ui.confirmLive.click();
  await new Promise(done => setImmediate(done));
  await sdk.clientTools.routeDesk({topic:'army',action:'check'});
  type('Actually, I am Navy. Fictional Orange.');
  await sdk.onDisconnect({reason:'error'});
  resolve();
  await new Promise(done => setImmediate(done));
  assert.equal(ui.guidance.href, undefined);
  assert.equal(ui.localDraft.hidden, true);
  assert.equal(ui.handoff.hidden, true);
  assert.match(ui.help.textContent, /last reply/i);
  ui.export.click();
  assert.doesNotMatch(await output.blob.text(), /Army|Orange|Navy|Pickup confirmed/);
});

for (const [code, guidance] of [
  ['SIGNING_BUSY', /another.*starting/i], ['SIGNING_TIMEOUT', /timed out/i],
  ['SIGNING_FAILED', /private agent.*tool/i],
  ['OTHER', /check microphone access/i]
]) {
  test('failed startup restores practice and requires fresh confirmation for ' + code, async () => {
    let attempts = 0;
    const { ui, type, transcript } = page(async () => {
      attempts++;
      throw Object.assign(Error('fictional provider detail'), { code });
    });
    await ui.live.click();
    ui.confirmLive.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(ui.help.textContent, guidance);
    assert.match(ui.help.textContent, /local practice/i);
    assert.doesNotMatch(ui.help.textContent, /fictional provider detail/);
    assert.equal(ui.caller.disabled, false);
    type('I need help with TAP.');
    assert.ok(transcript().includes('I need help with TAP.'));
    await ui.live.click();
    assert.equal(ui.modal.open, true);
    assert.equal(attempts, 1);
  });
}

// No device or network access. Keep copies of callbacks to simulate events
// queued by the browser before cancellation and delivered after a new turn.
function practiceVoice(available = async () => 'available') {
  const spoken = [], recordings = [], checks = [];
  let cancellations = 0;
  class Recognition {
    get processLocally() { return this.local; }
    set processLocally(value) { this.local = value; }
    static available(options) { checks.push(options); return available(); }
    start() {
      assert.equal(this.processLocally, true);
      assert.equal(this.lang, 'en-US');
      recordings.push(this);
      this.result = this.onresult;
      this.fail = this.onerror;
      this.end = this.onend;
    }
    abort() { this.aborted = true; }
    stop() { this.onend?.(); }
  }
  const local = { localService: true, lang: 'en-US' };
  const p = page(undefined, {
    SpeechRecognition: Recognition,
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: {
      getVoices: () => [{ localService: false, lang: 'en-US' }, local],
      speak(u) {
        assert.equal(u.voice, local);
        spoken.push({ text: u.text, end: u.onend, fail: u.onerror, start: u.onstart });
        u.onstart();
      },
      cancel() { cancellations++; }
    }
  });
  return { ...p, spoken, recordings, checks, get cancellations() { return cancellations; } };
}
const settleVoice = () => new Promise(resolve => setImmediate(resolve));
const dictation = (transcript, isFinal = true) => ({
  results: [Object.assign([{ transcript }], { isFinal })]
});

test('editing interrupts speech and protects a correction from suggested consent', async () => {
  const p = practiceVoice();
  const {ui, type, edit, transcript, spoken} = p;
  type('I need transition counseling');
  const yes = ui.answers.firstElementChild;
  assert.equal(ui.state.textContent, 'Relay speaking');
  edit('Actually I need Navy SkillBridge help');
  assert.equal(p.cancellations, 1);
  assert.equal(yes.disabled, true);
  ui.conditions.children[1].click();
  assert.equal(ui.answers.firstElementChild.disabled, true);
  yes.onclick();
  assert.equal(transcript().length, 3);
  type(ui.caller.value);
  spoken[0].fail();
  spoken[0].end();
  await settleVoice();
  assert.equal(ui.route.textContent, 'SkillBridge member support');
  assert.equal(ui.state.textContent, 'Relay speaking');
  assert.equal(ui.answers.firstElementChild.disabled, false);
  yes.onclick();
  assert.equal(transcript().length, 5);
  assert.equal(ui.result.hidden, true);
  const current = ui.answers.firstElementChild;
  spoken[1].end();
  await settleVoice();
  assert.equal(ui.answers.firstElementChild, current);
  p.answer('No, thanks');
  assert.equal(ui.result.textContent, 'Declined');
});

test('a final local result is editable and cannot agree to a transfer on its own', async () => {
  const p = practiceVoice();
  const {ui, recordings, type, transcript} = p;
  type('I need transition counseling');
  await ui.mic.click();
  assert.equal(p.checks[0].processLocally, true);
  assert.equal(p.cancellations, 1);
  assert.equal(ui.mic['aria-pressed'], 'true');
  assert.equal(ui.answers.firstElementChild.disabled, true);
  const [r] = recordings;
  r.result(dictation('Yes', false));
  assert.equal(ui.caller.value, '');
  r.result(dictation('Yes'));
  r.result(dictation('Yes, transfer me'));
  r.end();
  assert.equal(ui.caller.value, 'Yes');
  assert.equal(ui.mic['aria-pressed'], 'false');
  assert.equal(transcript().length, 3);
  assert.equal(ui.answers.firstElementChild.disabled, true);
  await ui.mic.click();
  assert.equal(recordings.length, 1);
  assert.equal(ui.caller.value, 'Yes');
  type('No, thanks');
  assert.equal(ui.result.textContent, 'Declined');
  assert.doesNotMatch(ui.help.textContent, /check the wording/i);
});

for (const action of ['edit', 'cancel', 'reset', 'hide', 'sources', 'compare']) {
  test('late local dictation after ' + action + ' cannot overwrite a reply or reopen input', async () => {
    const {ui, edit, recordings, events, sources} = practiceVoice();
    await ui.mic.click();
    const [r] = recordings;
    if (action === 'edit') edit('No, thanks');
    if (action === 'cancel') await ui.mic.click();
    if (action === 'reset') ui.reset.click();
    if (action === 'hide') events.get('pagehide')();
    if (action === 'sources') sources.click();
    if (action === 'compare') ui.compare.click();
    const help = ui.help.textContent;
    r.result(dictation('Yes'));
    r.fail();
    r.end();
    assert.equal(ui.caller.value, action === 'edit' ? 'No, thanks' : '');
    assert.equal(ui.help.textContent, help);
    assert.equal(r.aborted, true);
    assert.equal(ui.mic['aria-pressed'], 'false');
  });
}

for (const action of ['cancel', 'type and clear', 'timeout']) {
  test('a delayed on-device availability check cannot start after ' + action, async () => {
    let finish;
    const {ui, edit, recordings, tick} = practiceVoice(() => new Promise(resolve => { finish = resolve; }));
    const pending = ui.mic.click();
    assert.match(ui.mic['aria-label'], /cancel/i);
    if (action === 'cancel') await ui.mic.click();
    if (action === 'type and clear') { edit('A correction'); edit(''); }
    if (action === 'timeout') await tick();
    finish('available');
    await pending;
    assert.equal(recordings.length, 0);
    assert.equal(ui.mic['aria-pressed'], 'false');
    assert.equal(ui.answers.firstElementChild.disabled, false);
  });
}

test('dictation errors and timeouts retire the old request without waiting for an end event', async () => {
  const {ui, recordings, tick} = practiceVoice();
  await ui.mic.click();
  recordings[0].fail();
  assert.equal(ui.mic['aria-pressed'], 'false');
  await ui.mic.click();
  recordings[0].result(dictation('Yes'));
  assert.equal(ui.caller.value, '');
  await tick();
  assert.equal(recordings[1].aborted, true);
  assert.match(ui.help.textContent, /timed out/i);
  assert.equal(ui.caller.disabled, false);
  await ui.mic.click();
  recordings[2].result(dictation('No'));
  assert.equal(ui.caller.value, 'No');
});

test('local speech that never ends returns to text and ignores late errors after reset', async () => {
  const {ui, type, tick, spoken, transcript} = practiceVoice();
  type('Navy SkillBridge');
  await tick();
  assert.match(ui.stageNote.textContent, /unavailable/);
  ui.reset.click();
  type('I need transition counseling');
  spoken[0].fail();
  spoken[0].end();
  await settleVoice();
  assert.equal(spoken.length, 2);
  assert.equal(ui.state.textContent, 'Relay speaking');
  assert.equal(transcript().length, 3);
});

test('skip while the sample caller is speaking completes once and ignores queued speech events', async () => {
  const {ui, tick, spoken, transcript} = practiceVoice();
  const play = ui.play.click();
  spoken[0].end();
  await settleVoice();
  await tick();
  assert.equal(spoken.length, 2);
  ui.skip.click();
  spoken[1].end();
  spoken[1].fail();
  await play;
  assert.equal(transcript().length, 9);
  assert.equal(ui.result.textContent, 'Question ready');
});

test('a dictated correction changes the office only on Send and the new offer needs its own answer', async () => {
  const {ui, recordings, answer, transcript, output} = practiceVoice();
  ui.cards.children[0].click();
  answer('Yes, both');
  const oldYes = ui.answers.firstElementChild;
  await ui.mic.click();
  const parts = ['Yes,', 'actually I meant Navy.'].map(text => dictation(text).results[0]);
  recordings[0].result({ results: parts });
  assert.equal(ui.caller.value, 'Yes, actually I meant Navy.');
  assert.match(ui.next.href, /home\.army\.mil/);
  assert.equal(transcript().length, 5);
  ui.say.onsubmit({ preventDefault() {} });
  assert.match(ui.next.href, /skillbridge\.mil\/contacts/);
  oldYes.onclick();
  assert.equal(transcript().length, 7);
  assert.equal(ui.handoff.hidden, true);
  answer('Draft a question instead');
  await ui.copy.click();
  assert.doesNotMatch(output.copied, /Army|host|cycle/);
  ui.export.click();
  assert.doesNotMatch(await output.blob.text(), /Army|home\.army\.mil|Pickup confirmed|actually I meant/i);
});

test('incomplete or oversized dictation never leaves a partial yes ready to submit', async () => {
  const {ui, recordings, type, transcript} = practiceVoice();
  type('I need transition counseling');
  for (const suffix of ['', 'x'.repeat(380)]) {
    await ui.mic.click();
    recordings.at(-1).result({results: [dictation('Yes').results[0], dictation(suffix).results[0]]});
    assert.equal(ui.caller.value, '');
    ui.say.onsubmit({preventDefault() {}});
    assert.equal(transcript().length, 3);
    assert.equal(ui.mic['aria-pressed'], 'false');
  }
});

test('a hidden tab cannot resume dictation or accept a late answer on return', async () => {
  const {ui, document, events, recordings} = practiceVoice();
  await ui.mic.click();
  document.hidden = true;
  events.get('visibilitychange')();
  assert.equal(recordings[0].aborted, true);
  document.hidden = false;
  events.get('visibilitychange')();
  recordings[0].result(dictation('Yes'));
  assert.equal(ui.caller.value, '');
  assert.equal(recordings.length, 1);
});

test('an old availability failure cannot close a newer dictation attempt', async () => {
  let rejectFirst, n = 0;
  const {ui, recordings} = practiceVoice(() => ++n === 1 ?
    new Promise((_, reject) => { rejectFirst = reject; }) : 'available');
  const pending = ui.mic.click();
  await ui.mic.click();
  await ui.mic.click();
  rejectFirst(Error('fictional detail'));
  await pending;
  assert.equal(ui.mic['aria-pressed'], 'true');
  assert.ok(!ui.modal.open);
  recordings[0].result(dictation('No, thanks'));
  assert.equal(ui.caller.value, 'No, thanks');
});

test('unavailable local recognition never starts a remote substitute', async () => {
  for (const check of [() => 'downloadable', () => { throw Error('fictional detail'); }]) {
    const {ui, recordings} = practiceVoice(check);
    await ui.mic.click();
    assert.equal(recordings.length, 0);
    assert.equal(ui.modal.open, true);
    assert.equal(ui.mic['aria-pressed'], 'false');
    assert.doesNotMatch(ui.dialogText.innerHTML, /fictional detail\b/);
    ui.toInput.click();
    assert.equal(ui.caller.focusCount, 1);
  }
});

for (const [mode, action, expected] of [
  ['open', 'transfer', 'simulated_pickup'], ['away', 'note', 'drafted']
]) {
  test('starting and clearing a live edit spends a prior yes for ' + action, async () => {
    const p = await recoveryPage();
    p.ui.conditions.children.find(el => el.dataset.condition === mode).click();
    const sdk = await p.connect();
    await p.route(sdk, 'check');
    sdk.onMessage({ source: 'user', message: 'Yes' });
    p.edit('Actually Navy. Fictional Lavender.');
    p.edit('');
    assert.equal(await p.route(sdk, action), 'needs_confirmation');
    assert.deepEqual(p.messages, []);
    assert.deepEqual(p.transcript(), ['Yes']);
    p.type('Yes');
    await settleVoice();
    assert.equal(await p.route(sdk, action), expected);
    await p.ui.live.click();
  });

  test('a pending live correction blocks ' + action + ' and stale checks without revealing text', async () => {
    const p = await recoveryPage();
    p.ui.conditions.children.find(el => el.dataset.condition === mode).click();
    const sdk = await p.connect();
    await p.route(sdk, 'check');
    p.edit('Actually Navy. Fictional Lavender.');
    sdk.onMessage({ source: 'user', message: 'Yes' });
    for (const request of [{action, topic:'army'}, {action:'check', topic:'service'}]) {
      const response = await sdk.clientTools.routeDesk(request);
      const result = JSON.parse(response);
      assert.equal(result.status, 'blocked');
      assert.equal(result.connected, false);
      assert.doesNotMatch(response, /Lavender|Navy|Army|office|next_step|suggested_question|typing/i);
    }
    assert.match(p.ui.help.textContent, /send or clear/i);
    assert.equal(p.ui.caller.value, 'Actually Navy. Fictional Lavender.');
    assert.deepEqual(p.messages, []);
    assert.deepEqual(p.transcript(), ['Yes']);
    p.ui.export.click();
    assert.doesNotMatch(await p.output.blob.text(), /Lavender|Navy|Pickup confirmed|Question prepared/);
    p.ui.say.onsubmit({preventDefault() {}});
    await settleVoice();
    assert.deepEqual(p.messages, ['Actually Navy. Fictional Lavender.']);
    assert.equal(await p.route(sdk, 'check'), 'blocked');
    await p.route(sdk, 'check', 'service');
    assert.equal(await p.route(sdk, action, 'service'), 'needs_confirmation');
    assert.equal(p.ui.route.textContent, 'SkillBridge member support');
    await p.ui.live.click();
  });
}

for (const reason of ['error','remote','local']) {
  test('an unsent edit at ' + reason + ' disconnect cannot become a question for an old office', async () => {
    const p = await recoveryPage();
    const sdk = await p.connect();
    await p.route(sdk, 'check');
    sdk.onMessage({ source:'user', message:'Yes' });
    p.edit('Actually, Navy. Fictional Blue.');
    if (reason === 'error') await sdk.onError('fictional provider detail');
    if (reason === 'remote') await sdk.onDisconnect();
    if (reason === 'local') await p.ui.live.click();
    assert.equal(p.ui.caller.value, '');
    assert.equal(p.ui.localDraft.hidden, true);
    assert.equal(p.ui.handoff.hidden, true);
    assert.equal(p.ui.guidance.href, undefined);
    assert.match(p.ui.help.textContent, /not sent/i);
    p.ui.export.click();
    assert.doesNotMatch(await p.output.blob.text(), /Army|Navy|Blue|Pickup confirmed/);
    assert.deepEqual(p.messages, []);
    const next = await p.connect();
    assert.equal(await p.route(next, 'check', 'tap'), 'available');
    assert.equal(await p.route(next, 'transfer', 'tap'), 'needs_confirmation');
    await p.ui.live.click();
  });
}

test('a voice yes while editing cannot grant permission after clearing, but a spoken stop still works', async () => {
  const p = await recoveryPage();
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  p.edit('Fictional Blue');
  sdk.onMessage({source:'user', message:'Yes'});
  p.edit('');
  assert.equal(await p.route(sdk,'transfer'), 'needs_confirmation');
  p.edit('Fictional Green');
  sdk.onMessage({source:'user', message:'No, thanks'});
  assert.equal(p.ui.result.textContent, 'Declined');
  assert.equal(await p.route(sdk,'decline'), 'declined');
  assert.equal(p.ui.caller.value, 'Fictional Green');
  await p.ui.live.click();
  assert.equal(p.ui.result.textContent, 'Declined');
  assert.equal(p.ui.localDraft.hidden, true);
});

test('a locally rejected reply cannot leave the previous transfer approved', async () => {
  const p = await recoveryPage();
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  sdk.onMessage({source:'user', message:'Yes'});
  p.type('Actually, Navy. fictional@example.invalid');
  assert.match(p.ui.help.textContent, /personal details/i);
  assert.deepEqual(p.messages, []);
  assert.doesNotMatch(p.transcript().join(' '), /example|Navy/);
  assert.equal(p.ui.caller.value, '');
  p.edit('');
  assert.equal(await p.route(sdk, 'transfer'), 'blocked');
  assert.equal(await p.route(sdk, 'check'), 'blocked');
  p.type('Navy SkillBridge');
  await settleVoice();
  assert.deepEqual(p.messages,['Navy SkillBridge']);
  assert.equal(await p.route(sdk,'check','service'), 'available');
  assert.equal(await p.route(sdk,'transfer','service'), 'needs_confirmation');
  await p.ui.live.click();
});

test('typing and then deleting while a typed yes is in flight still revokes it', async () => {
  let finish;
  const p = await recoveryPage(() => new Promise(resolve => { finish = resolve; }));
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  p.type('Yes');
  p.edit('Wait');
  p.edit('');
  finish();
  await settleVoice();
  assert.equal(await p.route(sdk, 'transfer'), 'needs_confirmation');
  assert.deepEqual(p.messages, ['Yes']);
  await p.ui.live.click();
});

test('failure of an older live reply does not restore text the caller already replaced and erased', async () => {
  let fail;
  const p = await recoveryPage(() => new Promise((_, reject) => { fail = reject; }));
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  p.type('Yes');
  p.edit('Correction');
  p.edit('');
  fail(Error('fictional detail'));
  await settleVoice();
  assert.equal(p.ui.caller.value, '');
  assert.doesNotMatch(p.ui.help.textContent, /fictional detail/);
  assert.equal(await p.route(sdk, 'transfer'), 'needs_confirmation');
  await p.ui.live.click();
});

test('unsubmitted details do not silently replace a completed question after disconnect', async () => {
  const p = await recoveryPage();
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  sdk.onMessage({source:'user',message:'Draft a question instead'});
  assert.equal(await p.route(sdk, 'note'), 'drafted');
  const original = p.ui.take.textContent;
  p.edit('Actually, Navy. Fictional Sunset.');
  await sdk.onDisconnect();
  assert.match(p.ui.help.textContent, /previous details/i);
  assert.equal(p.ui.localDraft.hidden, true);
  await p.ui.copy.click();
  assert.equal(p.output.copied, original);
  p.ui.export.click();
  assert.doesNotMatch(await p.output.blob.text(), /Navy|Sunset/);
  assert.deepEqual(p.messages, []);
});

test('a fresh typed answer may repeat canceled wording without an intervening tool call', async () => {
  const p = await recoveryPage();
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  p.type('Yes');
  await settleVoice();
  p.edit('Wait');
  p.edit('');
  p.type('Yes');
  await settleVoice();
  assert.deepEqual(p.messages, ['Yes','Yes']);
  assert.equal(await p.route(sdk, 'transfer'), 'stopped');
  await p.ui.live.click();
});

test('a delayed delivered correction is kept even when the next edit was erased', async () => {
  let finish;
  const p = await recoveryPage(() => new Promise(resolve => { finish = resolve; }));
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  p.type('Actually I meant Navy');
  p.edit('Wait');
  p.edit('');
  finish();
  await settleVoice();
  assert.equal(await p.route(sdk,'check'), 'blocked');
  assert.equal(await p.route(sdk,'check','service'), 'available');
  assert.deepEqual(p.transcript(), ['Actually I meant Navy']);
  await p.ui.live.click();
});

for (const mode of ['open', 'away']) {
  test('spoken permission cannot overtake a pending correction at the ' + mode + ' desk', async () => {
    let finish;
    const p = await recoveryPage(() => new Promise(resolve => { finish = resolve; }));
    p.ui.conditions.children.find(el => el.dataset.condition === mode).click();
    const sdk = await p.connect();
    await p.route(sdk, 'check');
    p.type('Actually Navy. Fictional Violet.');
    sdk.onMessage({source:'user',message:'Yes'});
    const action = mode === 'open' ? 'transfer' : 'note';
    const result = await p.route(sdk, action);
    finish();
    await settleVoice();
    assert.equal(result, 'needs_confirmation');
    assert.match(p.ui.help.textContent, /confirm.*office/i);
    assert.deepEqual(p.messages, ['Actually Navy. Fictional Violet.']);
    await sdk.onDisconnect();
    assert.equal(p.ui.localDraft.hidden, true);
    assert.equal(p.ui.handoff.hidden, true);
    assert.equal(p.ui.copy.hidden, true);
  });
}

test('a spoken refusal during a delayed typed yes still closes the offer', async () => {
  let finish;
  const p = await recoveryPage(() => new Promise(resolve => { finish = resolve; }));
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  p.type('Yes');
  sdk.onMessage({source:'user',message:'No, stop'});
  finish();
  await settleVoice();
  assert.equal(p.ui.result.textContent, 'Declined');
  assert.equal(await p.route(sdk, 'transfer'), 'blocked');
  assert.doesNotMatch(p.ui.help.textContent, /confirm.*office/i);
  await p.ui.live.click();
});

test('an overlapping turn retires the old offer and requires a fresh check and answer', async () => {
  let finish;
  const p = await recoveryPage(() => new Promise(resolve => { finish = resolve; }));
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  p.type('Actually, I meant Navy');
  sdk.onMessage({source:'ai',message:'Should I try the transfer?'});
  finish();
  await settleVoice();
  assert.equal(p.ui.next.href, undefined);
  sdk.onMessage({source:'user',message:'Yes'});
  assert.equal(await p.route(sdk,'transfer'), 'blocked');
  sdk.onMessage({source:'user',message:'Navy SkillBridge help, please'});
  assert.equal(await p.route(sdk,'check','service'), 'available');
  assert.equal(await p.route(sdk,'transfer','service'), 'needs_confirmation');
  sdk.onMessage({source:'user',message:'Draft a question instead'});
  assert.equal(await p.route(sdk,'note','service'), 'drafted');
  await p.ui.copy.click();
  assert.doesNotMatch(p.output.copied, /Army|individual internship/);
  await p.ui.live.click();
});

test('failed delivery is distinguished from a never-submitted edit at disconnect', async () => {
  const p = await recoveryPage(() => Promise.reject(Error('fictional provider detail')));
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  p.type('Actually Navy. Fictional Blue.');
  await settleVoice();
  assert.equal(p.ui.caller.value, 'Actually Navy. Fictional Blue.');
  await sdk.onDisconnect();
  assert.match(p.ui.help.textContent, /not confirmed/i);
  assert.doesNotMatch(p.ui.help.textContent, /not sent|Blue|provider detail/i);
  assert.equal(p.ui.localDraft.hidden, true);
  assert.equal(p.ui.caller.value, '');
});

test('the result has a separate next steps download with no transcript or simulation log', async () => {
  const p = page();
  const {ui, output} = p;
  assert.equal(ui.saveSteps.hidden, true);
  ui.cards.children[0].click();
  p.answer('Yes, both');
  assert.equal(ui.saveSteps.hidden, true);
  p.type('Fictional Orchid. Actually, my host is listed now.');
  p.answer('Draft a question instead');
  assert.equal(ui.saveSteps.hidden, false);
  ui.saveSteps.click();
  assert.match(output.filename, /^Relay-next-steps-\d+\.txt$/);
  assert.match(output.blob.type, /^text\/plain/);
  const steps = await output.blob.text();
  assert.ok(steps.includes(ui.tip.textContent));
  assert.ok(steps.includes(ui.take.textContent));
  assert.ok(steps.includes(ui.guidance.href));
  assert.match(steps, /off-cycle/);
  assert.doesNotMatch(steps, /Orchid|actually|isn’t listed|Routing events|Caller agreed|Transfer declined|Simulated desk/i);
  assert.equal(output.copied, undefined);
  assert.match(ui.saveStatus.textContent, /download/i);
  await p.tick();
  assert.equal(output.revoked, 'blob:local');
  ui.reset.click();
  assert.equal(ui.saveSteps.hidden, true);
  assert.equal(ui.saveStatus.textContent, '');
});

for (const failure of ['failURL', 'failClick']) {
  test('a blocked next steps download offers selectable text and clears it on reset ' + failure, async () => {
    const p = page();
    const {ui, output} = p;
    draft(p);
    output[failure] = true;
    ui.saveSteps.click();
    assert.equal(ui.saveText.hidden, false);
    assert.ok(ui.saveText.textContent.includes(ui.take.textContent));
    assert.ok(ui.saveText.textContent.includes(ui.guidance.href));
    assert.match(ui.saveStatus.textContent, /select/i);
    assert.doesNotMatch(ui.saveStatus.textContent, /fictional/);
    if (failure === 'failClick') {
      await p.tick();
      assert.equal(output.revoked, 'blob:local');
    }
    ui.reset.click();
    assert.equal(ui.saveText.hidden, true);
    assert.equal(ui.saveText.textContent, '');
  });
}

test('saving a completed live question distinguishes earlier details from an unsent edit', async () => {
  const p = await recoveryPage();
  const sdk = await p.connect();
  sdk.onMessage({source:'user',message:'Army internship. Unlisted host and off cycle.'});
  await p.route(sdk, 'check');
  sdk.onMessage({source:'user',message:'Draft a question instead'});
  await p.route(sdk, 'note');
  p.edit('Actually Navy. Fictional Topaz.');
  for (const disconnected of [false,true]) {
    if (disconnected) await sdk.onDisconnect();
    for (const button of [p.ui.saveSteps, p.ui.export]) {
      button.click();
      const report = await p.output.blob.text();
      assert.match(report, /unsent or unconfirmed changes are excluded/i);
      assert.ok(report.includes(p.ui.take.textContent));
      assert.doesNotMatch(report, /Navy|Topaz/);
    }
  }
  p.ui.reset.click();
  draft(p);
  p.ui.saveSteps.click();
  assert.doesNotMatch(await p.output.blob.text(), /excluded/);
});

test('a confirmed service correction retires the former saved steps, clipboard button and draft', async () => {
  const p = await recoveryPage();
  const sdk = await p.connect();
  await p.route(sdk, 'check');
  sdk.onMessage({source:'user', message:'Draft a question instead'});
  await p.route(sdk,'note');
  p.output.failURL = true;
  p.ui.saveSteps.click();
  assert.match(p.ui.saveText.textContent, /Army/);
  sdk.onMessage({source:'user', message:'Actually I am Navy.'});
  assert.equal(p.ui.saveText.textContent, '');
  assert.equal(p.ui.saveSteps.hidden, true);
  assert.equal(p.ui.copy.hidden, true);
  assert.equal(p.ui.take.textContent, '');
  assert.equal(await p.route(sdk,'check'), 'blocked');
  await p.route(sdk,'check','service');
  sdk.onMessage({source:'user',message:'Just the official link'});
  p.output.failURL = false;
  p.ui.saveSteps.click();
  const steps = await p.output.blob.text();
  assert.match(steps, /SkillBridge member support/);
  assert.doesNotMatch(steps, /Army|Question to ask|host listing/);
  await p.ui.live.click();
});

test('a delayed correction marks an early save and removes the warning once delivered', async () => {
  let finish;
  const p = await recoveryPage(() => new Promise(resolve => { finish = resolve; }));
  const sdk = await p.connect();
  await p.route(sdk,'check');
  p.type('Actually, my host is listed now.');
  p.ui.export.click();
  assert.match(await p.output.blob.text(), /changes are excluded/);
  p.edit('Wait');
  p.edit('');
  finish();
  await settleVoice();
  await p.route(sdk,'check');
  p.ui.export.click();
  assert.doesNotMatch(await p.output.blob.text(), /changes are excluded/);
  await p.ui.live.click();
});

test('a blocked test note download never falls back to transcript or raw form fields', () => {
  const p = page();
  p.type('Navy SkillBridge. Fictional Lavender.');
  p.edit('Fictional Violet.');
  p.output.failClick = true;
  p.ui.export.click();
  assert.equal(p.ui.exportText.hidden, false);
  assert.match(p.ui.exportText.textContent, /SkillBridge member support/);
  assert.doesNotMatch(p.ui.exportText.textContent, /Lavender|Violet|device detail/);
  p.edit('');
  assert.equal(p.ui.exportText.hidden, true);
  assert.equal(p.ui.exportText.textContent, '');
});

for (const stage of ['offer', 'draft', 'guidance']) {
  test('mixed private corrections clear the ' + stage + ' and never save a previous office', async () => {
    const p = await recoveryPage();
    const sdk = await p.connect();
    await p.route(sdk,'check');
    const hear = message => sdk.onMessage({source:'user',message});
    if (stage === 'draft') {
      hear('Draft a question instead');
      await p.route(sdk,'note');
      assert.equal(p.ui.copy.hidden,false);
    }
    if (stage === 'guidance') hear('Just the official link');
    hear('Actually Navy, indigo@example.invalid.');
    assert.match(p.ui.help.textContent,/personal details/i);
    assert.equal(p.ui.next.href,undefined);
    assert.equal(p.ui.guidance.href,undefined);
    assert.equal(p.ui.saveSteps.hidden,true);
    assert.equal(p.ui.take.textContent,'');
    assert.equal(p.ui.copy.hidden,true);
    p.ui.export.click();
    assert.doesNotMatch(await p.output.blob.text(), /Army|home\.army|indigo|Navy/i);
    hear('Yes');
    assert.equal(await p.route(sdk,'check'), 'blocked');
    hear('Navy SkillBridge');
    assert.equal(await p.route(sdk,'check'), 'blocked');
    assert.equal(await p.route(sdk,'check','service'), stage === 'guidance' ? 'guidance_only' : 'available');
    assert.equal(await p.route(sdk,'transfer','service'), stage === 'guidance' ? 'blocked' : 'needs_confirmation');
    assert.doesNotMatch(p.transcript().join(' '), /indigo|example.invalid/i);
    await p.ui.live.click();
  });
}

test('a private agent reflection cannot put a detected contact detail back on screen', async () => {
  const p = await recoveryPage();
  const sdk = await p.connect();
  for (const message of ['fictional@example.invalid', 'indigo at example dot invalid', 'five five five zero one zero zero']) {
    sdk.onMessage({source:'user',message});
    sdk.onMessage({source:'ai',message:'I heard ' + message});
    assert.ok(!p.transcript().join(' ').includes(message));
  }
  await p.ui.live.click();
});

test('an employer taking over a participant call sees the right form and a clean download', async () => {
  const p = await recoveryPage();
  const sdk = await p.connect();
  sdk.onMessage({source:'user',message:'Army internship. Unlisted host. Off cycle. Both steps done.'});
  await p.route(sdk,'check');
  sdk.onMessage({source:'user',message:'Actually we have already submitted our employer application.'});
  assert.equal(await p.route(sdk,'check'), 'blocked');
  assert.equal(await p.route(sdk,'check','status'), 'available');
  sdk.onMessage({source:'user',message:'Draft a question instead'});
  assert.equal(await p.route(sdk,'note','status'), 'drafted');
  assert.match(p.ui.onPage.textContent, /Status of an Existing Application/);
  p.ui.saveSteps.click();
  const note = await p.output.blob.text();
  assert.match(note, /existing SkillBridge application/i);
  assert.doesNotMatch(note, /unlisted|cycle|Army|packet|home\.army/i);
  await p.ui.live.click();
});

for (const [prefix, button, title] of [['save','saveSteps','Next steps'], ['export','export','Test note']]) {
  test(title + ' can be recovered after a silently ignored download without automatic copying', async () => {
    const p = page(), {ui, output} = p;
    draft(p);
    const actions = ui[prefix + 'Recovery'], preview = ui[prefix + 'Preview'];
    const text = ui[prefix + 'Text'], status = ui[prefix + 'Status'];
    assert.equal(actions.hidden, true);
    output.silent = true;
    ui[button].click();
    const report = await output.blob.text();
    assert.equal(output.filename, undefined);
    assert.equal(output.copied, undefined);
    assert.match(status.textContent, /requested.*copy/i);
    assert.doesNotMatch(status.textContent, /saved|copied/i);
    assert.equal(actions.hidden, false);
    assert.equal(actions.scrollCount, 1);
    assert.equal(text.hidden, true);
    assert.equal(text.textContent, '');
    assert.equal(preview['aria-expanded'], 'false');
    await p.tick(); // The temporary file URL can expire before a caller needs help.
    assert.equal(output.revoked, 'blob:local');
    preview.click();
    assert.equal(text.hidden, false);
    assert.equal(text.textContent, report);
    assert.equal(preview['aria-expanded'], 'true');
    ui.sound.click();
    assert.equal(actions.scrollCount, 1);
    assert.equal(text.textContent, report);
    preview.click();
    assert.equal(text.hidden, true);
    assert.equal(text.textContent, '');
    assert.equal(output.copied, undefined);
    await ui[prefix + 'Copy'].click();
    assert.equal(output.copied, report);
    assert.equal(status.textContent, title + ' copied.');
    assert.equal(ui.copied.textContent, '');
    ui.reset.click();
    assert.equal(actions.hidden, true);
    assert.equal(status.textContent, '');
  });

  test(title + ' supports manual selection after both file and clipboard denial', async () => {
    const p = page(), {ui, output} = p;
    draft(p);
    output.unsupported = true;
    ui[button].click();
    assert.equal(output.filename, undefined);
    const text = ui[prefix + 'Text'], status = ui[prefix + 'Status'];
    assert.equal(text.hidden, false);
    assert.ok(text.textContent.includes(ui.guidance.href));
    assert.equal(ui[prefix + 'Preview']['aria-expanded'], 'true');
    ui[prefix + 'Preview'].click();
    let selected;
    p.document.createRange = () => ({ selectNodeContents(node) { selected = node; } });
    p.window.getSelection = () => ({
      removeAllRanges() {}, addRange() {}, toString() { return selected.textContent.replaceAll('\r\n','\n'); }
    });
    p.clipboard.writeText = async () => { throw Error('fictional device detail'); };
    await ui[prefix + 'Copy'].click();
    assert.equal(selected, text);
    assert.equal(text.hidden, false);
    assert.match(status.textContent, /highlighted/);
    p.window.getSelection = () => null;
    await ui[prefix + 'Copy'].click();
    assert.match(status.textContent, /select/i);
    assert.doesNotMatch(status.textContent, /highlighted|copied|device detail/);
  });
}

test('a failed clipboard request cannot reopen old steps after a new action', async () => {
  for (const action of ['export','reset','saveSteps','savePreview','pagehide','copy']) {
    const p = page(), {ui} = p;
    draft(p);
    ui.saveSteps.click();
    let fail;
    p.clipboard.writeText = () => new Promise((_, reject) => { fail = reject; });
    const pending = ui.saveCopy.click();
    p.clipboard.writeText = async () => {};
    if (action === 'pagehide') p.events.get('pagehide')();
    else await ui[action].click();
    if (action === 'savePreview') ui.savePreview.click();
    fail(Error('late denial'));
    await pending;
    assert.equal(ui.saveText.hidden, true, action);
    assert.equal(ui.saveText.textContent, '', action);
    assert.doesNotMatch(ui.saveStatus.textContent, /select|highlighted/i);
    if (action === 'copy') assert.equal(ui.copied.textContent, 'Question copied.');
    if (['export','reset','pagehide'].includes(action)) assert.equal(ui.saveRecovery.hidden, true);
  }
});

test('an edit retires both clipboard feedback and draft recovery before a live correction', async () => {
  const p = await recoveryPage(), {ui} = p;
  const sdk = await p.connect();
  await p.route(sdk,'check');
  sdk.onMessage({source:'user',message:'Draft a question instead'});
  await p.route(sdk,'note');
  ui.saveSteps.click();
  ui.savePreview.click();
  await ui.copy.click();
  assert.equal(ui.copied.textContent, 'Question copied.');
  p.edit('Actually Navy. Fictional Quartz.');
  assert.equal(ui.copied.textContent, '');
  assert.equal(ui.saveRecovery.hidden, true);
  assert.equal(ui.saveText.textContent, '');
  ui.export.click();
  await ui.exportCopy.click();
  assert.match(p.output.copied, /changes are excluded/);
  assert.doesNotMatch(p.output.copied, /Quartz|Navy/);
  p.edit('');
  assert.equal(ui.exportStatus.textContent, '');
  let finish;
  p.clipboard.writeText = () => new Promise(resolve => { finish = resolve; });
  ui.saveSteps.click();
  const copying = ui.saveCopy.click();
  sdk.onMessage({source:'user',message:'Actually, Navy.'});
  finish();
  await copying;
  assert.equal(ui.saveStatus.textContent, '');
  assert.equal(ui.saveRecovery.hidden, true);
  assert.equal(ui.saveSteps.hidden, true);
  await ui.live.click();
});

test('a clipboard reply after leaving the page cannot expose the previous question', async () => {
  const p = page();
  draft(p);
  let finish;
  p.clipboard.writeText = () => new Promise(resolve => { finish = resolve; });
  const pending = p.ui.copy.click();
  p.events.get('pagehide')();
  finish();
  await pending;
  assert.equal(p.ui.copied.textContent, '');
});

test('download controls identify their selectable text and start collapsed', () => {
  for (const prefix of ['save', 'export']) {
    assert.ok(markup.includes('id="' + prefix + 'Recovery" hidden'));
    assert.ok(markup.includes('id="' + prefix + 'Preview" aria-expanded="false" aria-controls="' + prefix + 'Text"'));
    assert.ok(markup.includes('id="' + prefix + 'Text" tabindex="0" hidden'));
  }
  assert.match(markup, /\.recovery button \{[^}]*min-height:44px/);
});

test('a delayed denial cannot replace a second copy or expose another caller’s test note', async () => {
  const p = page(), {ui} = p;
  p.type('Fictional Daffodil. Navy SkillBridge.');
  ui.export.click();
  const expected = await p.output.blob.text();
  let fail;
  p.clipboard.writeText = () => new Promise((_, reject) => { fail = reject; });
  const first = ui.exportCopy.click();
  p.clipboard.writeText = async text => { p.output.copied = text; };
  await ui.exportCopy.click();
  fail(Error('denied'));
  await first;
  assert.equal(ui.exportText.textContent, '');
  assert.equal(ui.exportStatus.textContent, 'Test note copied.');
  assert.equal(p.output.copied, expected);
  assert.doesNotMatch(p.output.copied, /Daffodil/);
  p.clipboard.writeText = () => new Promise((_, reject) => { fail = reject; });
  const old = ui.exportCopy.click();
  draft(p);
  ui.export.click();
  fail(Error('denied'));
  await old;
  assert.equal(ui.exportText.hidden, true);
  assert.match(ui.exportStatus.textContent, /requested/);
  ui.exportPreview.click();
  assert.match(ui.exportText.textContent, /Army/);
  assert.doesNotMatch(ui.exportText.textContent, /SkillBridge member support|Daffodil/);
});

test('the live confirmation tells a text-only caller when the microphone is required', async () => {
  const p = await recoveryPage();
  await p.ui.live.click();
  assert.match(p.ui.dialogText.innerHTML, /requires microphone access even if you type/i);
  assert.match(p.ui.dialogText.innerHTML, /text only, use local practice/i);
  assert.match(p.ui.dialogText.innerHTML, /credits/);
  assert.equal(p.signed(), 0);
  p.ui.close.click();
  assert.equal(p.signed(), 0);
});

function visibility(p, hidden) {
  p.document.hidden = hidden;
  p.events.get('visibilitychange')();
}

for (const action of ['a tab switch','navigation','dismissal']) {
  test('a stale voice confirmation cannot start a session after ' + action, async () => {
    const p = await recoveryPage(), {ui} = p;
    await ui.live.click();
    const oldConfirm = ui.confirmLive.onclick;
    if (action === 'a tab switch') {
      visibility(p, true);
      visibility(p, false);
    } else if (action === 'navigation') {
      p.events.get('pagehide')({persisted:true});
      p.events.get('pageshow')({persisted:true});
    } else ui.close.click();
    assert.equal(ui.modal.open, false);
    oldConfirm();
    await settleVoice();
    assert.equal(p.signed(), 0);
    await ui.live.click();
    oldConfirm();
    await settleVoice();
    assert.equal(p.signed(), 0);
    assert.equal(ui.modal.open, true);
    ui.confirmLive.click();
    await settleVoice();
    assert.equal(p.signed(), 1);
    await ui.live.click();
  });
}

test('the voice prompt explains what happens when the caller switches apps', async () => {
  const p = await recoveryPage();
  await p.ui.live.click();
  assert.match(p.ui.dialogText.innerHTML, /switching tabs or apps ends/i);
  p.ui.close.click();
  assert.equal(p.signed(), 0);
});

test('a background tab cancels startup and ignores a late private connection', async () => {
  let pending, finish, stopped = 0;
  const p = page(options => {
    pending = options;
    return new Promise(resolve => { finish = () => resolve({ end: async () => { stopped++; } }); });
  });
  await p.ui.live.click();
  p.ui.confirmLive.click();
  await settleVoice();
  visibility(p,true);
  assert.equal(pending.signal.aborted, true);
  pending.onLine('user','Fictional Aspen');
  pending.onStatus('Listening');
  assert.equal(pending.routeDesk({topic:'army',action:'check'}).status,'blocked');
  visibility(p,false);
  finish();
  await settleVoice();
  assert.equal(stopped, 1);
  assert.match(p.ui.mode.textContent, /Local demo/);
  assert.equal(p.ui.caller.disabled, false);
  assert.match(p.ui.help.textContent, /canceled.*microphone/i);
  assert.doesNotMatch(p.transcript().join(' '), /Aspen/);
});

test('a hidden private desk revokes consent immediately and offers a local draft only after shutdown', async () => {
  let finish;
  const p = await recoveryPage(undefined, () => new Promise(resolve => { finish = resolve; }));
  const {ui} = p, sdk = await p.connect();
  sdk.onMessage({source:'user',message:'Army internship. Both steps done. Unlisted host and off cycle.'});
  await p.route(sdk, 'check');
  sdk.onMessage({source:'user',message:'Yes'});
  visibility(p,true);
  visibility(p,true);
  assert.equal(p.stops(), 1);
  assert.equal(ui.caller.disabled, true);
  assert.equal(ui.localDraft.hidden, true);
  assert.equal(await p.route(sdk,'transfer'), 'unavailable');
  visibility(p,false);
  sdk.onMessage({source:'user',message:'Fictional Heather'});
  assert.equal(ui.live.disabled, true);
  assert.match(ui.stageNote.textContent, /ending voice.*microphone/i);
  finish();
  await settleVoice();
  assert.equal(ui.localDraft.hidden, false);
  assert.match(ui.help.textContent, /hidden.*draft/i);
  assert.doesNotMatch(p.transcript().join(' '), /Heather/);
  assert.equal(ui.take.textContent, '');
  ui.localDraft.click();
  assert.match(ui.take.textContent, /isn’t listed.*outside the normal cycle/);
  assert.equal(p.signed(),1);
  assert.equal(p.stops(),1);
});

for (const pending of ['edit','sending']) {
  test('hiding the tab blocks a stale office during ' + pending, async () => {
    let resolve;
    const p = await recoveryPage(() => new Promise(done => { resolve = done; }));
    const sdk = await p.connect();
    await p.route(sdk,'check');
    (pending === 'edit' ? p.edit : p.type)('Actually I am Navy. Fictional Peach.');
    visibility(p,true);
    await settleVoice();
    visibility(p,false);
    resolve?.();
    await settleVoice();
    assert.equal(p.stops(),1);
    assert.equal(p.ui.caller.value,'');
    assert.equal(p.ui.localDraft.hidden,true);
    assert.equal(p.ui.guidance.href,undefined);
    assert.match(p.ui.help.textContent,pending === 'edit' ? /not sent/i : /not confirmed/i);
    p.ui.export.click();
    const note = await p.output.blob.text();
    assert.match(note, /unconfirmed changes are excluded/i);
    assert.doesNotMatch(note,/Army|Navy|Peach|Pickup confirmed/);
  });
}

test('a completed live question survives a tab switch without automatically restarting voice', async () => {
  const p = await recoveryPage(), sdk = await p.connect();
  await p.route(sdk, 'check');
  sdk.onMessage({source:'user',message:'Draft a question instead'});
  await p.route(sdk, 'note');
  const expected = p.ui.take.textContent;
  assert.ok(expected);
  visibility(p,true);
  await settleVoice();
  visibility(p,false);
  assert.equal(p.stops(),1);
  assert.equal(p.ui.take.textContent,expected);
  await p.ui.copy.click();
  assert.equal(p.output.copied,expected);
  await p.ui.live.click();
  assert.equal(p.ui.modal.open,true);
  assert.equal(p.signed(),1);
  p.ui.close.click();
});

for (const persisted of [true,false]) {
  test('navigation clears private text before the page is stored, persisted=' + persisted, async () => {
    const p = await recoveryPage(), sdk = await p.connect();
    sdk.onMessage({source:'user',message:'Fictional Clover. Army internship.'});
    await p.route(sdk,'check');
    p.edit('Fictional Maple');
    p.ui.export.click();
    p.sources.click();
    p.events.get('pagehide')({persisted});
    assert.equal(p.ui.caller.value,'');
    assert.doesNotMatch(p.transcript().join(' '), /Clover/);
    assert.equal(p.ui.modal.open,false);
    assert.equal(p.ui.exportRecovery.hidden,true);
    assert.equal(p.ui.guidance.href,undefined);
    assert.equal(p.ui.next.href,undefined);
    assert.equal(p.stops(),1);
    p.events.get('pageshow')({persisted:true});
    await settleVoice();
    p.type('Navy SkillBridge');
    sdk.onMessage({source:'user',message:'Fictional Tulip'});
    assert.match(p.ui.route.textContent,/SkillBridge member support/);
    assert.doesNotMatch(p.transcript().join(' '), /Clover|Maple|Tulip/);
    assert.equal(p.signed(),1);
  });
}

test('switching away silences practice without discarding a correction or losing its office', async () => {
  const p = practiceVoice();
  p.type('Army internship');
  visibility(p,true);
  assert.equal(p.cancellations,1);
  visibility(p,false);
  p.edit('Actually Navy');
  visibility(p,true);
  visibility(p,false);
  p.spoken[0].end();
  await settleVoice();
  assert.equal(p.ui.caller.value,'Actually Navy');
  p.type(p.ui.caller.value);
  assert.match(p.ui.route.textContent,/SkillBridge member support/);
  p.spoken.at(-1).end();
});

test('navigation retires a speaking sample and its timer before a new practice call', async () => {
  const p = practiceVoice();
  const playback = p.ui.play.click();
  p.events.get('pagehide')({persisted:true});
  assert.equal(p.ui.skip.hidden,true);
  p.events.get('pageshow')({persisted:true});
  p.type('Navy SkillBridge');
  p.spoken[0].end();
  await playback;
  assert.equal(p.spoken.length,2);
  assert.match(p.ui.route.textContent,/SkillBridge member support/);
  p.spoken.at(-1).end();
});

test('hiding during a microphone prompt retires the transport even if the SDK connects later', async () => {
  const { createLiveClient } = await import('./live.js');
  let connect, options, signed = 0, stopped = 0;
  const p = page(createLiveClient({
    canUseMic: () => true,
    request: async () => {
      signed++;
      return {ok:true, json:async () => ({signedUrl:'wss://api.elevenlabs.io/test?signature=fictional'})};
    },
    loadSDK: async () => ({Conversation:{startSession(callbacks) {
      options = callbacks;
      return new Promise(resolve => { connect = () => resolve({ endSession() { stopped++; } }); });
    }}})
  }));
  await p.ui.live.click();
  p.ui.confirmLive.click();
  await settleVoice();
  visibility(p,true);
  visibility(p,false);
  p.type('Navy SkillBridge');
  connect();
  await settleVoice();
  options.onConnect();
  options.onMessage({source:'user',message:'Fictional Wren'});
  const answer = await options.clientTools.routeDesk({topic:'army',action:'transfer'});
  assert.equal(JSON.parse(answer).status,'unavailable');
  assert.equal(stopped,1);
  assert.equal(signed,1);
  assert.match(p.ui.route.textContent,/SkillBridge member support/);
  assert.doesNotMatch(p.transcript().join(' '),/Wren/);
});

test('slow voice shutdown across history restoration cannot erase a newer practice draft', async () => {
  let finish;
  const p = await recoveryPage(undefined, () => new Promise(resolve => { finish = resolve; }));
  const sdk = await p.connect();
  await p.route(sdk,'check');
  visibility(p,true);
  p.events.get('pagehide')({persisted:true});
  p.events.get('pageshow')({persisted:true});
  visibility(p,false);
  draft(p);
  const result = p.ui.take.textContent;
  assert.ok(result);
  finish();
  await settleVoice();
  sdk.onDisconnect();
  await settleVoice();
  assert.equal(p.stops(),1);
  assert.equal(p.signed(),1);
  assert.equal(p.ui.take.textContent,result);
  assert.equal(p.ui.result.textContent,'Question ready');
  assert.match(p.ui.mode.textContent,/Local demo/);
});

test('a failed background hangup warns about the microphone and requires a fresh confirmation', async () => {
  const p = await recoveryPage(undefined, () => { throw Error('Fictional provider detail'); });
  await p.connect();
  visibility(p,true);
  await settleVoice();
  visibility(p,false);
  assert.match(p.ui.help.textContent,/close this tab.*microphone/i);
  assert.doesNotMatch(p.ui.help.textContent,/Fictional provider/);
  assert.equal(p.stops(),1);
  assert.equal(p.signed(),1);
  await p.ui.live.click();
  assert.equal(p.ui.modal.open,true);
  assert.equal(p.signed(),1);
});

test('restored practice cannot accept a queued comparison selection from before navigation', () => {
  const p = page();
  p.ui.compare.click();
  const old = p.ui.dialogText.children.at(-1).children[0];
  p.events.get('pagehide')({persisted:true});
  p.events.get('pageshow')({persisted:true});
  p.type('Navy SkillBridge');
  p.ui.compare.click();
  old.onclick();
  assert.equal(p.ui.modal.open,true);
  assert.match(p.ui.route.textContent,/SkillBridge member support/);
  assert.equal(p.ui.handoff.hidden,true);
  p.ui.dialogText.children.at(-1).children[0].click();
  assert.equal(p.ui.result.textContent,'Question ready');
});

test('switching apps during the sample stops narration for the remaining turns', async () => {
  const p = practiceVoice();
  const playing = p.ui.play.click();
  visibility(p,true);
  visibility(p,false);
  await settleVoice();
  await p.tick();
  assert.equal(p.spoken.length,1);
  if (!p.ui.skip.hidden) p.ui.skip.click();
  await p.tick();
  await playing;
  assert.equal(p.ui.result.textContent,'Question ready');
  assert.equal(p.transcript().length,9);
});

test('a newly confirmed live session ignores late callbacks and permission from the hidden one', async () => {
  const p = await recoveryPage();
  const first = await p.connect();
  await p.route(first,'check');
  first.onMessage({source:'user',message:'Yes'});
  visibility(p,true);
  await settleVoice();
  visibility(p,false);
  assert.equal(p.signed(),1);
  const second = await p.connect();
  assert.equal(p.signed(),2);
  assert.notEqual(first,second);
  assert.equal(await p.route(second,'check'), 'available');
  first.onMessage({source:'user',message:'Yes'});
  first.onMessage({source:'ai',message:'Fictional Indigo'});
  first.onDisconnect();
  assert.equal(await p.route(first,'transfer'),'unavailable');
  assert.equal(await p.route(second,'transfer'),'needs_confirmation');
  assert.doesNotMatch(p.transcript().join(' '),/Indigo/);
  second.onMessage({source:'user',message:'Yes'});
  assert.equal(await p.route(second,'transfer'),'stopped');
  await p.ui.live.click();
  assert.equal(p.stops(),2);
});
