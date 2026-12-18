// Each replay starts from the same fictional script, never from a caller's session.
(function (root) {
  'use strict';

  const conditions = { drop: 'Steps away', open: 'Available', away: 'After hours', offline: 'Status offline' };
  const outcomes = new Set([
    'Check unavailable', 'No transfer attempted', 'Transfer stopped', 'Transfer declined',
    'Declined', 'Question ready', 'Simulated pickup'
  ]);
  const events = new Set([
    'Destination matched', 'Desk available', 'Desk unavailable', 'Status service offline',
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

  // Only desk-authored templates can enter a download. Do not try to redact
  // free text, serialize the session or rely on the demo's input filters.
  function practiceNote(snapshot, channel, label) {
    const { topics, questionFor } = root.RelayDesk;
    const { mode, topic, outcome, trace, note } = snapshot;
    const route = typeof topic === 'string' && Object.hasOwn(topics, topic) ? topics[topic] : null;
    const condition = typeof mode === 'string' && Object.hasOwn(conditions, mode)
      ? conditions[mode] : Object.values(conditions).includes(label) ? label : 'Unknown';
    const path = Array.isArray(trace) ? trace.filter(event => events.has(event)) : [];
    const question = route && outcome === 'Question ready' &&
      [false, true].some(unlisted => [false, true].some(offCycle =>
        questionFor(topic, { unlisted, offCycle }) === note));
    return [
      'Relay  /  Practice record',
      'Channel    ' + (channel === 'Live' ? 'ElevenLabs' : 'Local practice'),
      'Simulated desk    ' + condition,
      'Outcome    ' + (outcomes.has(outcome) ? outcome : 'Incomplete'),
      '',
      'Destination    ' + (route?.office || 'Unresolved'),
      'Next step    ' + (route?.step || 'Clarify the request before choosing an office.'),
      'Official guidance    ' + (route?.url || 'No destination selected'),
      'Question    ' + (question ? note : 'None prepared'),
      '',
      'Routing events',
      ...(path.length ? path.map(event => '- ' + event) : ['No checks yet.']),
      '',
      'Simulation only. No real transfer or appointment. No transcript included.',
      ''
    ].join('\r\n');
  }

  root.RelayComparison = { compare, practiceNote };
})(globalThis);
