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
      const { url, office } = D.topics[topic];
      assert.ok(snapshot.note);
      for (const piece of [snapshot.nextStep, office, url, snapshot.note, ...snapshot.trace, 'After hours', 'ElevenLabs']) {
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

test('all nine listing and timing combinations export only the controlled draft', () => {
  const hosts = ['My host is listed', 'My host is unlisted', 'I am unsure if my host is listed'];
  const dates = ['I can start on cycle', 'I need an off-cycle start', 'I am unsure if my dates match the cohort'];
  const values = [false, true, null];
  const drafts = new Set();
  for (const [i, host] of hosts.entries()) {
    for (const [j, date] of dates.entries()) {
      const session = D.create('away');
      session.reply('Army internship');
      session.reply('Yes, both');
      session.reply(host + '. ' + date + '. Fictional Bluebell.');
      session.reply('Yes');
      const snapshot = session.get();
      const question = D.questionFor('army', {unlisted: values[i], offCycle: values[j]});
      assert.equal(snapshot.note, question);
      const report = practiceNote(snapshot, 'Practice');
      assert.ok(report.includes('Question    ' + question));
      assert.doesNotMatch(report, /Bluebell/);
      assert.doesNotMatch(practiceNote({...snapshot, note: question + ' Bluebell'}, 'Practice'), /Bluebell/);
      drafts.add(question);
    }
  }
  assert.equal(drafts.size, 9);
});

test('the final listing and timing survive 1,944 simulated corrections and exports', () => {
  const hosts = ['my host is listed', 'my host is unlisted', 'I am unsure whether my host is listed'];
  const dates = ['my dates fit the cohort', 'my dates do not match the cohort', 'I am unsure if my dates fit the cohort'];
  const values = [false, true, null];
  const initial = hosts.flatMap(h => dates.map(d => h + ' and ' + d));
  let count = 0;
  for (const [i, host] of hosts.entries()) {
    for (const [j, date] of dates.entries()) {
      const expected = D.questionFor('army', {unlisted: values[i], offCycle: values[j]});
      for (const first of initial) {
        for (const join of ['. Correction, ', ', actually ', ' but ']) {
          for (const last of [host + ' and ' + date, date + ' and ' + host]) {
            const input = first + join + last + '.';
            for (const mode of ['drop', 'away', 'open', 'private']) {
              const session = D.create(mode === 'private' ? 'away' : mode);
              if (mode === 'private') {
                session.observe(input);
                session.tool({topic: 'army', action: 'check'});
                session.observe('Yes');
                session.tool({topic: 'army', action: 'note'});
              } else {
                session.reply('Army internship');
                session.reply('Yes, both');
                if (mode === 'drop') session.reply('Yes');
                session.reply(input);
                assert.equal(session.get().note, '');
                session.reply(mode === 'open' ? 'Draft a question instead' : 'Yes');
              }
              const snapshot = session.get();
              assert.equal(snapshot.note, expected, mode + ' ' + input);
              const report = practiceNote(snapshot, 'Practice');
              assert.ok(report.includes(expected));
              assert.equal(field(report, 'Next step'), snapshot.nextStep, mode + ' ' + input);
              assert.ok(!snapshot.trace.includes('Pickup confirmed'));
              count++;
            }
          }
        }
      }
    }
  }
  assert.equal(count, 1944);
});

function field(report, label) {
  const prefix = label + '    ';
  const rows = report.split(/\r?\n/).filter(line => line.startsWith(prefix));
  assert.equal(rows.length, 1, label);
  return rows[0].slice(prefix.length);
}

for (const [mode, answer, outcome] of [
  ['away', 'Yes', 'Question ready'], ['drop', 'Just the official link', 'Guidance only'],
  ['open', 'Yes', 'Simulated pickup'], ['open', 'No thanks', 'Declined'],
  ['offline', '', 'Check unavailable']
]) {
  test('corrected steps survive export for ' + outcome, () => {
    const d = D.create(mode);
    d.reply('Army internship. My host is unlisted. Actually my host is listed. I need an off-cycle start.');
    d.reply('Yes, both');
    if (answer) d.reply(answer);
    const s = d.get();
    assert.equal(s.outcome, outcome);
    assert.match(s.nextStep, /off-cycle/);
    assert.doesNotMatch(s.nextStep, /packet/);
    const report = practiceNote(s, 'Practice');
    assert.equal(field(report, 'Next step'), s.nextStep);
    assert.equal(field(report, 'Question'), s.note || 'None prepared');
    assert.equal(field(report, 'Official guidance'), D.topics.army.url);
  });
}

test('an uncertain host and date export as checks without asserting either exception', () => {
  const d = D.create('away');
  d.reply('Army internship. Both steps completed. Unlisted host and off cycle.');
  d.reply('I am unsure whether my host is listed and I am unsure if my dates fit the cohort.');
  d.reply('Yes');
  const report = practiceNote(d.get(), 'Practice');
  assert.match(field(report, 'Next step'), /verify the host listing and start dates/);
  assert.doesNotMatch(report, /isn’t listed|outside the normal cycle|off-cycle approval/);
});

test('an unrelated follow-up cannot strip the next step from a completed live draft', () => {
  const d = D.create('away');
  d.observe('Army internship. Both steps completed. Unlisted host and off cycle.');
  d.tool({topic:'army', action:'check'});
  d.observe('Yes');
  d.tool({topic:'army', action:'note'});
  const before = d.get();
  d.observe('Thank you.');
  assert.deepEqual(d.get(), before);
  assert.equal(field(practiceNote(d.get(), 'Live'), 'Next step'), before.nextStep);
});

test('changing the host after a live draft retires the stale question and keeps the timing', () => {
  const d = D.create('away');
  const action = action => d.tool({topic:'army', action}).status;
  d.observe('Army internship. Both steps done. Unlisted host and off cycle.');
  action('check');
  d.observe('Yes');
  assert.equal(action('note'), 'drafted');
  d.observe('Actually, my host is listed now.');
  assert.equal(d.get().note, '');
  assert.equal(action('note'), 'blocked');
  assert.equal(action('check'), 'unavailable');
  assert.equal(action('note'), 'needs_confirmation');
  d.observe('Yes');
  assert.equal(action('note'), 'drafted');
  const report = practiceNote(d.get(), 'Live');
  assert.match(field(report,'Next step'), /off-cycle/);
  assert.match(field(report,'Question'), /outside the normal cycle/);
  assert.doesNotMatch(report, /isn’t listed|individual internship packet/);
});

test('reports reject untrusted next steps and conflicting templates for the same office', () => {
  const d = D.create('away');
  d.reply('Army internship. Both steps completed. I need an off-cycle start.');
  d.reply('Yes');
  const s = d.get();
  for (const nextStep of ['Fictional Mauve', s.nextStep + '\r\nFictional Mauve', D.topics.tap.step,
    D.topics.army.step, ['Fictional Mauve'], null, undefined]) {
    const report = practiceNote({...s, nextStep}, 'Live');
    assert.equal(field(report, 'Next step'), s.nextStep);
    assert.doesNotMatch(report, /Mauve|installation’s transition office/);
  }
  const clean = practiceNote({...s, nextStep:'Fictional Mauve', note:'Fictional Mauve'}, 'Practice');
  assert.equal(field(clean, 'Next step'), D.topics.army.step);
  assert.equal(field(clean, 'Question'), 'None prepared');
  assert.doesNotMatch(clean, /Mauve/);
});

test('a service correction after a completed draft still requires Army prerequisites', () => {
  const d = D.create('away');
  d.tool({ topic: 'service', action: 'check' });
  d.observe('Yes');
  d.tool({ topic: 'service', action: 'note' });
  d.observe('Actually I am Army.');
  assert.equal(d.get().note, '');
  assert.equal(d.tool({topic:'army', action:'check'}).status, 'blocked');
  d.observe('Yes, both');
  assert.equal(d.tool({topic:'army', action:'check'}).status, 'unavailable');
  assert.equal(d.tool({topic:'army', action:'note'}).status, 'needs_confirmation');
});

for (const [turn, outcome] of [
  ['Just the official link', 'Guidance only'], ['Actually no, cancel the draft', 'Declined'],
  ['Stop. Fictional@example.invalid', 'Declined']
]) {
  test('a completed draft can be withdrawn with ' + turn, () => {
    const d = D.create('away');
    d.reply('Army internship. Both steps completed. My host is unlisted.');
    d.reply('Yes');
    const original = d.get().note;
    assert.ok(original);
    d.observe(turn);
    assert.equal(d.get().outcome, outcome);
    assert.equal(d.get().note, '');
    assert.equal(d.tool({topic:'army', action:'check'}).status, 'blocked');
    const steps = RelayComparison.nextSteps(d.get());
    assert.ok(steps.includes(D.topics.army.url));
    for (const text of [steps, practiceNote(d.get(),'Live')]) {
      assert.ok(!text.includes(original));
      assert.doesNotMatch(text, /Fictional|Question to ask/);
    }
  });
}

test('caller downloads allow only approved templates for the resolved office', () => {
  const secret = 'Fictional Amber\r\nhttps://example.invalid/secret';
  const d = D.create('away');
  d.reply('Navy SkillBridge');
  const pending = d.get();
  assert.equal(RelayComparison.nextSteps(pending), '');
  d.reply('Yes');
  const data = {...d.get(), trace:[secret], note:secret, nextStep:secret, url:secret,
    hint:secret, office:secret, mode:secret, caller:secret };
  for (const topic of [null, 'constructor', '__proto__', secret]) {
    assert.equal(RelayComparison.nextSteps({...data, topic}), '');
  }
  for (const note of [secret, D.topics.army.ask, D.topics.service.ask + secret]) {
    const steps = RelayComparison.nextSteps({...data, note}, secret);
    assert.ok(steps.includes(D.topics.service.step));
    assert.doesNotMatch(steps, /Fictional|example\.invalid|Question to ask|Army|Routing events|excluded/);
  }
});

test('all 45 topic and issue combinations save only the matching question and step', () => {
  for (const topic of Object.keys(D.topics)) {
    for (const unlisted of [false, true, null]) for (const offCycle of [false, true, null]) {
      const facts = {unlisted, offCycle};
      const note = D.questionFor(topic, facts);
      const nextStep = D.stepFor(topic, facts);
      const data = {topic, state:'end', outcome:'Question ready', note, nextStep};
      const steps = RelayComparison.nextSteps(data);
      assert.ok(steps.includes(nextStep));
      assert.ok(steps.includes(note));
      assert.ok(steps.includes(D.topics[topic].url));
      const refused = RelayComparison.nextSteps({...data, outcome:'Declined'});
      assert.ok(!refused.includes(note));
      assert.ok(refused.includes(nextStep));
    }
  }
});

for (const stage of ['offer', 'draft', 'link']) {
  test('a refused or corrected ' + stage + ' cannot export a superseded Army office', () => {
    const d = D.create('away');
    d.observe('Army internship. Both steps completed. Unlisted host.');
    d.tool({topic:'army', action:'check'});
    if (stage === 'draft') {
      d.observe('Yes');
      d.tool({topic:'army', action:'note'});
    }
    if (stage === 'link') d.observe('Just the official link');
    d.observe('No, I meant Navy.');
    assert.equal(d.get().note, '');
    assert.doesNotMatch(practiceNote(d.get(), 'Live'), /Army|home\.army\.mil|individual internship/);
    assert.doesNotMatch(RelayComparison.nextSteps(d.get()), /Army|home\.army\.mil/);
    assert.equal(d.tool({topic:'army', action:'check'}).status, 'blocked');
    d.observe('Yes');
    for (const action of ['transfer','note']) {
      assert.equal(d.tool({topic:'service', action}).status, 'blocked');
    }
    if (stage === 'link') {
      assert.equal(d.tool({topic:'service', action:'check'}).status, 'guidance_only');
      assert.match(RelayComparison.nextSteps(d.get()), /SkillBridge member support/);
    }
  });
}

test('redacted changes across five offices and four stages never leak into either download', () => {
  let checked = 0;
  for (const topic of Object.keys(D.topics)) {
    for (const stage of ['offer','fallback','draft','link']) {
      for (const change of ['Actually Navy', 'I meant my company', 'Correction, not off cycle', 'I missed my PSB']) {
        for (const stop of ['', 'Stop. ']) {
          const d = D.create(stage === 'offer' ? 'open' : 'away');
          d.tool({topic,action:'check'});
          if (stage === 'draft') {
            d.observe('Yes');
            d.tool({topic,action:'note'});
          }
          if (stage === 'link') d.observe('Just the official link');
          assert.equal(d.get().topic, topic);
          d.observe(stop + change + '. Fictional Iris, iris@example.invalid');
          d.observe('Yes');
          assert.equal(d.get().topic,null);
          assert.equal(d.get().note,'');
          assert.equal(d.get().outcome, stop ? 'Declined' : '');
          for (const action of ['check','transfer','note']) {
            assert.equal(d.tool({topic,action}).status,'blocked');
          }
          assert.equal(RelayComparison.nextSteps(d.get()),'');
          const report = practiceNote(d.get(),'Live');
          assert.doesNotMatch(report,/Iris|Navy|example|@|https?:|Pickup confirmed|Question prepared/);
          d.endSession();
          assert.equal(d.draftLocally(),false);
          checked++;
        }
      }
    }
  }
  assert.equal(checked,160);
});
