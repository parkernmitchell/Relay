// Each replay starts from the same fictional script, never from a caller's session.
(function (root) {
  'use strict';

  const conditions = { drop: 'Steps away', open: 'Available', away: 'After hours', offline: 'Status offline' };
  const outcomes = new Set([
    'Session ended', 'Guidance only', 'Check unavailable', 'No transfer attempted', 'Transfer stopped', 'Transfer declined',
    'Declined', 'Question ready', 'Simulated pickup'
  ]);
  const events = new Set([
    'Live session ended', 'Destination matched', 'Official guidance shown', 'Desk available', 'Desk unavailable', 'Status service offline',
    'Caller agreed', 'Caller declined', 'Transfer declined', 'No pickup on recheck',
    'Status check failed', 'Question prepared locally', 'Pickup confirmed'
  ]);

  function compare(desk = root.RelayDesk) {
    return Object.keys(conditions).map(mode => {
      const session = desk.create(mode);
      const turns = [{ speaker: 'agent', text: desk.say.open }];
      for (const text of desk.scenarios[0].turns) {
        if (session.get().state === 'end') break;
        turns.push({ speaker: 'user', text }, { speaker: 'agent', text: session.reply(text) });
      }
      const { outcome, topic, trace, note } = session.get();
      return { mode, outcome, office: desk.topics[topic]?.office || 'Unresolved', topic, note, trace, turns };
    });
  }

  // Build every approved question and its matching instruction from the
  // same templates as the screen. Never copy arbitrary snapshot strings.
  const { topics, questionFor, stepFor, references } = root.RelayDesk;
  const templates = new Map();
  for (const topic of Object.keys(topics)) {
    const pairs = new Map();
    for (const unlisted of [false, true, null]) {
      for (const offCycle of [false, true, null]) {
        const facts = { unlisted, offCycle };
        pairs.set(questionFor(topic, facts), stepFor(topic, facts));
      }
    }
    templates.set(topic, pairs);
  }

  function instructions({ topic, outcome, note, nextStep }) {
    const pairs = templates.get(topic);
    if (!pairs) return null;
    const route = topics[topic];
    const question = outcome === 'Question ready' && pairs.has(note) ? note : '';
    const step = question ? pairs.get(question) :
      Array.from(pairs.values()).find(value => value === nextStep) || route.step;
    return { route, step, question };
  }

  function nextSteps(snapshot, excluded = false) {
    const selected = instructions(snapshot);
    if (snapshot.state !== 'end' || !selected) return '';
    const { route, step, question } = selected;
    return [
      'Relay  /  Next steps',
      route.office, '',
      ...(excluded === true ? ['Review these earlier details. Unsent or unconfirmed changes are excluded.', ''] : []),
      step, '',
      ...(question ? ['Question to ask', question, ''] : []),
      route.source, route.url, route.hint, 'Sources checked    ' + references.reviewed, '',
      'Practice only. No real transfer, message or appointment.', ''
    ].join('\r\n');
  }

  function practiceNote(snapshot, channel, label, excluded = false) {
    const { mode, outcome, trace } = snapshot;
    const { route, step, question } = instructions(snapshot) || {};
    const condition = typeof mode === 'string' && Object.hasOwn(conditions, mode)
      ? conditions[mode] : Object.values(conditions).includes(label) ? label : 'Unknown';
    const path = Array.isArray(trace) ? trace.filter(event => events.has(event)) : [];
    return [
      'Relay  /  Practice record',
      'Channel    ' + (channel === 'Live' ? 'ElevenLabs' : 'Local practice'),
      'Simulated desk    ' + condition,
      'Outcome    ' + (outcomes.has(outcome) ? outcome : 'Incomplete'),
      '',
      ...(excluded === true ? ['Unsent or unconfirmed changes are excluded. Verify the details below.'] : []),
      'Destination    ' + (route?.office || 'Unresolved'),
      'Next step    ' + (step || 'Clarify the request before choosing an office.'),
      'Official guidance    ' + (route?.url || 'No destination selected'),
      ...(route ? ['On that page    ' + route.hint, 'Sources checked    ' + references.reviewed] : []),
      'Question    ' + (question || 'None prepared'),
      '',
      'Routing events',
      ...(path.length ? path.map(event => '- ' + event) : ['No checks yet.']),
      '',
      'Simulation only. No real transfer or appointment. No transcript included.',
      ''
    ].join('\r\n');
  }

  root.RelayComparison = { compare, practiceNote, nextSteps };
})(globalThis);
