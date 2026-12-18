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
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(key, value) { this[key] = value; }
  removeAttribute(key) { delete this[key]; }
  getContext() { return {}; }
  focus() {}
  scrollIntoView() {}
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

function page() {
  const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  const ui = Object.fromEntries(ids.map(id => [id, new Element()]));
  const delays = [];
  const output = {};
  const document = {
    getElementById(id) {
      assert.ok(Object.hasOwn(ui, id), 'Missing element ' + id);
      return ui[id];
    },
    createElement: () => new Element(),
    createTextNode: text => ({ textContent: text }),
    querySelectorAll(selector) {
      if (selector === '[data-condition]') return ui.conditions.children;
      if (selector === '#cards button') return ui.cards.children;
      return [];
    }
  };
  const context = createContext({
    document, location: { hostname: '', protocol: 'file:', pathname: '/index.html' },
    window: { addEventListener() {} },
    navigator: { clipboard: { async writeText(text) { output.copied = text; } } },
    matchMedia: () => ({ matches: true }), requestAnimationFrame() {},
    setTimeout(fn) { delays.push(fn); }, setInterval: () => 1, clearInterval() {},
    Blob, URL: { createObjectURL(blob) { output.blob = blob; return 'blob:local'; }, revokeObjectURL() {} }
  });
  for (const source of scripts) runInContext(source, context, { timeout: 1500 });
  const transcript = () => ui.lines.children.map(item => item.children[1].textContent);
  const answer = label => {
    const chip = ui.answers.children.find(button => button.textContent === label);
    assert.ok(chip, 'No suggested reply for ' + label);
    chip.click();
  };
  const type = text => {
    ui.caller.value = text;
    ui.say.onsubmit({ preventDefault() {} });
  };
  const tick = async () => {
    assert.ok(delays.length, 'expected a pending timer');
    delays.shift()();
    await new Promise(resolve => setImmediate(resolve));
  };
  return { ui, answer, type, transcript, output, tick };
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
