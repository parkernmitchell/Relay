import test from 'node:test';
import assert from 'node:assert/strict';
import './desk.js';
import './comparison.js';

const D = globalThis.RelayDesk;
const { compare, practiceNote } = globalThis.RelayComparison;

test('one sample caller reaches four distinct staffing paths', () => {
  const rows = compare();
  assert.deepEqual(rows.map(r => [r.mode, r.outcome, r.turns.length]), [
    ['drop', 'Question ready', 9], ['open', 'Simulated pickup', 7],
    ['away', 'Question ready', 7], ['offline', 'Check unavailable', 5]
  ]);
  for (const row of rows) {
    assert.equal(row.topic, 'army');
    assert.equal(row.office, D.topics.army.office);
    assert.deepEqual(row.turns[0], { speaker: 'agent', text: D.say.open });
    assert.deepEqual(row.turns.filter(t => t.speaker === 'user').map(t => t.text),
      D.scenarios[0].turns.slice(0, (row.turns.length - 1) / 2));
    assert.ok(!row.turns.some(t => t.text === D.say.done));
  }
  const [drop, open, away, offline] = rows;
  assert.ok(drop.trace.includes('No pickup on recheck'));
  assert.ok(open.trace.includes('Pickup confirmed'));
  assert.ok(!away.trace.includes('Caller agreed'));
  assert.ok(offline.trace.includes('Status service offline'));
  assert.equal(drop.note, away.note);
  assert.match(drop.note, /listed on SkillBridge.*outside the normal cycle/i);
  assert.equal(open.note, '');
  assert.equal(offline.note, '');
});

test('comparison uses fresh desks and cannot disturb an active caller', () => {
  const active = D.create('open');
  active.reply('We want to host an intern.');
  const before = active.get();
  const first = compare();
  const expected = structuredClone(first);
  first[0].trace.length = 0;
  first[0].turns[0].text = 'changed';
  assert.deepEqual(first[1], expected[1]);
  assert.deepEqual(compare(), expected);
  assert.deepEqual(active.get(), before);
  active.reply('Yes.');
  assert.equal(active.get().outcome, 'Simulated pickup');
});

test('notes include controlled instructions and retain every approved question variant', () => {
  for (const topic of Object.keys(D.topics)) {
    for (const issues of ['', 'Unlisted host', 'Off cycle', 'Unlisted host and off cycle']) {
      const session = D.create('away');
      session.observe(issues);
      session.tool({ topic, action: 'check' });
      session.observe('yes');
      session.tool({ topic, action: 'note' });
      const snapshot = session.get();
      const report = practiceNote(snapshot, 'Live', 'After hours');
      const { step, url, office } = D.topics[topic];
      assert.ok(snapshot.note);
      for (const piece of [step, office, url, snapshot.note, ...snapshot.trace, 'After hours', 'ElevenLabs']) {
        assert.ok(report.includes(piece), piece);
      }
    }
  }
});

test('a late change to the next call selector cannot relabel a saved outcome', () => {
  const session = D.create('open');
  session.reply('I need transition counseling.');
  session.reply('No thanks.');
  const snapshot = session.get();
  const note = practiceNote(snapshot, 'Practice', 'After hours');
  assert.match(note, /Available/);
  assert.match(note, /Caller declined/);
  assert.doesNotMatch(note, /After hours/);
  assert.ok(!note.includes(D.topics.tap.ask));
});

test('neither caller details nor arbitrary fields can become a practice note', () => {
  const secret = 'Case Violet demo@example.invalid';
  const session = D.create('away');
  session.reply('I need transition counseling.');
  session.reply(secret);
  session.reply('Yes.');
  const snapshot = session.get();
  const report = practiceNote(snapshot, 'Practice', 'After hours');
  assert.ok(!report.includes(secret));
  assert.ok(!report.includes('I need transition counseling.'));
  assert.ok(report.includes(D.topics.tap.ask));
  const hostile = {
    ...snapshot, mode: secret, note: secret, trace: [secret], url: secret, step: secret, transcript: secret
  };
  assert.ok(!practiceNote(hostile, secret, secret).includes(secret));
  const unknown = practiceNote({ ...hostile, outcome: secret, topic: '__proto__' }, secret, secret);
  assert.ok(!unknown.includes(secret));
  assert.match(unknown, /Unresolved/);
  assert.match(unknown, /Incomplete/);
});

test('export before intake offers no invented office, action or link', () => {
  const note = practiceNote(D.create().get(), 'Practice', 'Steps away');
  assert.match(note, /Clarify the request/);
  assert.match(note, /No checks yet/);
  assert.doesNotMatch(note, /https?:|undefined|null|Pickup confirmed/);
});
