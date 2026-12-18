// The checked-in HTML is a portable build. It needs no bundler or network.
import { readFile, writeFile } from 'node:fs/promises';
import { Script } from 'node:vm';
import assert from 'node:assert/strict';
import './desk.js';

const file = name => new URL(name, import.meta.url);
const [screen, app, desk, comparison] = await Promise.all(
  ['screen.html', 'app.js', 'desk.js', 'comparison.js'].map(name => readFile(file(name), 'utf8'))
);
for (const [name, source] of [['desk.js', desk], ['comparison.js', comparison], ['app.js', app]]) {
  assert(!source.toLowerCase().includes('</script'), 'Unexpected script terminator in ' + name);
  new Script(source, { filename: name });
}
const html = screen.replace('/*DESK*/', () => desk).replace('/*COMPARISON*/', () => comparison)
  .replace('/*APP*/', () => app);
assert([desk, comparison, app].every(source => html.includes(source)), 'Missing script placeholder');
assert(!html.includes('ELEVENLABS_API_KEY'), 'Keep key handling on the server');

// Derive the sample from the same state machine the caller sees.
const { scenarios, create, say } = globalThis.RelayDesk;
const sample = scenarios[0];
const session = create(sample.mode);
const transcript = ['Relay  /  ' + say.open];
for (const turn of sample.turns) {
  transcript.push('Caller  /  ' + turn, 'Relay  /  ' + session.reply(turn));
}
assert.equal(session.get().outcome, 'Question ready');
assert.match(session.get().note, /listed on SkillBridge.*outside the normal cycle/i);
const outputs = [
  ['index.html', html],
  ['sample-transcript.txt', transcript.join('\n\n') + '\n']
];
for (const [name, body] of outputs) {
  if (process.argv.includes('--check')) {
    const saved = await readFile(file(name), 'utf8');
    assert(saved.replaceAll('\r\n', '\n') === body.replaceAll('\r\n', '\n'),
      name + ' differs from its source. Run node build.mjs.');
  } else {
    await writeFile(file(name), body);
  }
  console.log(process.argv.includes('--check') ? 'Verified' : 'Built', name);
}
