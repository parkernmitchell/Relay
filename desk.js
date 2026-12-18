/* Both the practice page and the ElevenLabs client use this simulated desk.
 * The desk keeps routing flags in memory, never an address, name or transcript.
 * No function in this file calls a network, phone or messaging service.
 */
(function (root) {
  'use strict';

  const pages = {
    tap: 'https://installations.militaryonesource.mil/search?program-service=22',
    army: 'https://home.army.mil/imcom/customers/career-skills-program/soldier',
    sb: 'https://www.skillbridge.mil/contacts'
  };

  const topics = {
    tap: {
      label: 'Transition Assistance Program',
      office: 'Installation TAP office',
      url: pages.tap,
      step: 'Ask your installation’s transition office about initial counseling and the pre-separation briefing.',
      ask: 'How do I start or confirm my initial counseling and pre-separation briefing?'
    },
    army: {
      label: 'Army internship',
      office: 'Army CSP Virtual Center',
      url: pages.army,
      step: 'Ask the Army Career Skills Program Virtual Center how to schedule the CSP briefing and which internship paperwork applies.',
      ask: 'Which internship pathway fits my situation, and what paperwork should I request?'
    },
    service: {
      label: 'Service member',
      office: 'SkillBridge member support',
      url: pages.sb,
      step: 'On the SkillBridge contacts page, choose Service Member for guidance from your service.',
      ask: 'Who can explain my service’s SkillBridge process?'
    },
    employer: {
      label: 'New host company',
      office: 'SkillBridge employer support',
      url: pages.sb,
      step: 'On the SkillBridge contacts page, choose Interested Employer to ask how to host an intern.',
      ask: 'How can our organization apply to host SkillBridge participants?'
    },
    status: {
      label: 'Host application',
      office: 'Employer application status',
      url: pages.sb,
      step: 'On the SkillBridge contacts page, choose the option to check an existing employer application. I can’t see your record.',
      ask: 'How can our company check the status of our existing SkillBridge application?'
    }
  };

  const say = {
    open: 'Hi, I’m Relay, an AI demo for military transitions. Please leave out personal details. How can I help?',
    privacy: 'Let’s leave out personal details. Can you describe the question without names, numbers or documents?',
    role: 'Are you looking for an internship yourself, or calling on behalf of a company?',
    branch: 'Which service are you in? The Army has a separate internship process.',
    both: 'Have you completed both initial counseling and the pre-separation briefing?',
    company: 'Is your company looking to become a host, or checking an application it already submitted?',
    unknown: 'I can help with transition counseling, internships or hosting a service member. Which do you need?',
    noDecision: 'I can’t determine eligibility, approve a request or access individual records. I can help you find the right office.',
    check: 'A counselor is available in this demo. Would you like me to try a simulated transfer?',
    away: 'No one is available at the demo desk. Would you like a question you can take to the office?',
    lost: 'The counselor in our demo just stepped away, so I stopped the transfer. Would you like a question you can use when you contact the office?',
    no: 'Understood. I haven’t transferred you or sent anything. The next step is on your screen.',
    accepted: 'The simulated counselor confirmed pickup. That completes the demo. No real call was made.',
    again: 'Please say yes or no, or tell me what you’d like to change.',
    safe: 'I can’t confirm a handoff. Use the office listed on screen. No call was placed.',
    done: 'That’s the end of this practice call. Start a new call to try another scenario.',
    number: 'The Army Career Skills Program Virtual Center number is one eight hundred, three two five, four seven one five.',
    limit: 'I can’t promise a callback or submit anything. You can use the official contact page.',
    retry: 'I can’t check desk availability right now. Use the official contact on screen. Nothing was sent.',
    briefing: 'Have you completed the pre-separation briefing?',
    counseling: 'Have you completed initial counseling?'
  };


  const parse = input => String(input || '').toLowerCase()
    .replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  // This filter covers demo examples only. Keep personal information out of all tests.
  const pii = s => /(@|https?:|www\.|(?:\d[\s().-]*){6,}|\b(?:ssn|social security|my name is|my full name|my address|my phone|my email|date of birth|dod id|case number|password)\b)/i.test(s);
  const safeUser = s => pii(s) ? '[Personal details omitted]' : String(s).slice(0, 450);

  // Affirming a completed briefing is distinct from accepting a transfer or a draft.
  const yes = s => /^(yes|yeah|yep|yup|sure|okay|ok|go ahead|i agree|absolutely|do it|please do|id like that)( please| do| go ahead| thanks| thank you| now| id like that| sounds good| do that| try it)*$/.test(s);
  const transferYes = s => /^(?:(?:yes|please|sure) )?(?:try the transfer|connect me|transfer me)(?: please| now)?$/.test(s);
  const draftYes = s => /^(?:(?:yes|please|sure) )?(?:draft it|write it|what should i ask)(?: please)?$/.test(s);
  // A caller can explicitly choose a local question over a transfer. Require
  // both the alternative and a complete request, never just a draft keyword.
  function draftInstead(s) {
    const text = s.replace(/\binstead of (?:transferring me|(?:a|the) transfer)\b/, 'instead');
    const request = text.replace(/^(?:please )?(?:(?:dont|do not) (?:transfer|connect)(?: me)?|i (?:dont|do not) want (?:a|the) transfer|skip the transfer|no(?: transfer| thanks)?) (?:but )?/, '');
    if (request === text && !/\binstead\b/.test(request)) return false;
    return /^(?:yes |instead )?(?:(?:can|could|would) you )?(?:please )?(?:just )?(?:(?:draft|write|prepare) (?:it|(?:a|the|my) (?:question|note))|(?:i want|id like|i would like) a (?:question|note))(?: instead)?(?: please)?$/.test(request);
  }
  // Negating an action is different from saying "my dates don't match."
  const refusal = s => /^(?:(?:actually|please|sorry) )*(?:no(?! longer\b)|nope|nah|not now|not yet|hold on|wait)\b/.test(s) ||
    /\b(?:never mind|nevermind|decline|cancel|stop|rather not|said no|changed my mind|withdraw my consent|no thanks|no thank you|no transfer|no draft)\b/.test(s) ||
    /\b(?:dont|do not|never|not to|no longer)(?: (?:want|need|try|you|to|me|a|the|that|any|simulated))* (?:consent|agree|connect|transfer|handoff|call|do that|send|draft|question|note|write|proceed|go ahead)\b/.test(s) ||
    /\b(?:dont|do not|never|dont want to|dont want that)$/.test(s);
  const incomplete = s => /\b(?:havent|didnt|not (?:yet|sure|both|complete|completed|finish|finished|done|do|have|attend|the briefing|the counseling)|unsure|just one|neither|dont know)\b/.test(s) ||
    /\b(?:only (?:did|completed|finished|one|the|initial|counseling|briefing)|still need (?:counseling|the briefing)|missing (?:one|the briefing|counseling)|need to (?:attend|finish|complete))\b/.test(s);
  const completed = s => /\b(?:did|finished|completed|done|had|through)\b/.test(s) ||
    /\b(?:is|are|both|steps|counseling|briefing|iic|psb) (?:now )?complete\b/.test(s);
  const counseling = s => /\b(?:iic|(?:initial )?counsel+ing)\b/.test(s);
  const briefing = s => /\b(?:psb|pre ?sep(?:aration)?)\b/.test(s) ||
    (/\bbriefing\b/.test(s) && !/\bcsp briefing\b/.test(s));
  const bothDone = s => !incomplete(s) && (/^both$/.test(s) || (completed(s) &&
    (/\bboth\b/.test(s) || (counseling(s) && briefing(s)))));

  // Keep two independent facts. A correction to one must never erase the other.
  function readIssues(s) {
    const issue = {};
    if (/\b(?:unlisted|(?:not|isnt|arent|no longer) (?:yet )?(?:listed|on (?:the )?(?:skill ?bridge(?: list)?|list))|missing from (?:the )?(?:skill ?bridge )?list)\b/.test(s)) {
      issue.unlisted = true;
    } else if (/\b(?:(?:is|are|its|theyre|now|actually) (?:listed|on (?:the )?(?:skill ?bridge(?: list)?|list))|listed (?:now|after all))\b/.test(s)) {
      issue.unlisted = false;
    }
    if (/\b(?:(?:(?:not|no longer) |(?:dont|do not|no longer) need (?:an? )?)off cycle|on cycle|within the (?:normal|standard|regular) cycle|dates? (?:now )?(?:match|fit|align with|line up with)(?: the)? (?:cohort|schedule))\b/.test(s)) {
      issue.offCycle = false;
    } else if (/\boff cycle\b|\boutside\b.*\b(?:cycle|cohort|dates|schedule)\b|\b(?:dates?|timing|schedule)\b.*\b(?:dont|doesnt|do not|does not)\b.*\b(?:line up|match|align|fit)\b/.test(s)) {
      issue.offCycle = true;
    }
    return issue;
  }

  function questionFor(t, issue = {}) {
    if (!Object.hasOwn(topics, t)) return '';
    if (t !== 'army') return topics[t].ask;
    if (issue.offCycle && issue.unlisted) {
      return 'My host company isn’t listed on SkillBridge and my start date falls outside the normal cycle. What paperwork and approvals do I need for an individual internship?';
    }
    if (issue.offCycle) return 'What paperwork and approvals do I need to start an internship outside the normal cycle?';
    if (issue.unlisted) return 'My host company isn’t listed on SkillBridge. How do I request the individual internship packet?';
    return topics.army.ask;
  }

  function create(mode = 'drop') {
    let condition = mode;
    let topic = null, state = 'start', outcome = '', note = '';
    let trace = [], checked = false, consent = false, clarify = 0;
    let issue = {}, awaitingSteps = false;

    function get() {
      return {mode: condition, topic, state, outcome, note, trace: trace.slice(), checked, clarify};
    }

    function setMode(value) {
      if (['open', 'away', 'drop', 'offline'].includes(value)) condition = value;
    }

    function clearOffer() {
      state = 'start';
      topic = null;
      outcome = note = '';
      checked = consent = false;
      trace = [];
    }

    function step(t) {
      if (t === 'army' && issue.offCycle && issue.unlisted) {
        return 'Ask the Army Career Skills Program Virtual Center whether you need an individual internship packet and which approvals apply to a start outside the normal cycle.';
      }
      if (t === 'army' && issue.offCycle) return 'Ask the Army Career Skills Program Virtual Center which dates and approvals apply to an off-cycle start.';
      if (t === 'army' && issue.unlisted) return 'Ask the Army Career Skills Program Virtual Center whether you need an individual internship packet for your host.';
      return topics[t].step;
    }

    // In live mode the browser observes each caller turn before the agent invokes a tool.
    function observe(input) {
      recordTurn(input, true);
    }

    function recordTurn(input, live) {
      consent = false;
      const s = parse(input);
      const pending = state === 'offer' || state === 'note';
      if (pending && !pii(input) && draftInstead(s)) {
        if (state === 'offer') {
          checked = false;
          state = 'note';
          outcome = 'Transfer declined';
          trace.push('Transfer declined');
        }
        consent = true; // Only action="note" can use this answer.
        return {};
      }
      // Honor a stop even when the rest of the turn must be redacted.
      const unclearAlternative = state === 'offer' && /\binstead\b/.test(s) && /\b(?:draft|write|question|note)\b/.test(s);
      if (pending && (refusal(s) || unclearAlternative)) {
        tool({topic, action: 'decline'});
        return {};
      }
      if (pii(input)) return {};
      if (state === 'end') {
        issue = {};
        if (transferYes(s) || draftYes(s)) clearOffer();
      }
      const facts = readIssues(s);
      Object.assign(issue, facts);
      if (pending) {
        consent = yes(s) || (state === 'offer' ? transferYes(s) : draftYes(s));
        // A live agent must check again after a correction. Local replies
        // handle the new topic or repeat the corrected question below.
        if (live && !consent && (Object.keys(facts).length ||
          /\b(?:actually|correction|instead|i meant|army|navy|air force|marines?|coast guard|space force|employer|company|counseling|briefing|iic|psb|application)\b/.test(s))) {
          clearOffer();
        }
      }
      return facts;
    }

    function tool({topic: t, action} = {}) {
      // A tool request can use the latest answer only once. A mismatched
      // destination or action must not leave an unused yes for a retry.
      const confirmed = consent;
      consent = false;
      if (!Object.hasOwn(topics, t) || !['check', 'transfer', 'note', 'decline'].includes(action)) {
        return {status: 'invalid', reply: say.safe};
      }
      function result(status, reply) {
        return {
          status, simulated: true, office: topics[t].office, next_step: step(t), reply,
          suggested_question: t === topic && note ? note : undefined
        };
      }

      if (action === 'check') {
        if (t === topic && ['Declined', 'Transfer declined', 'Question ready'].includes(outcome)) {
          return result('blocked', say.no);
        }
        clearOffer();
        if (t !== 'tap') awaitingSteps = false;
        if (t !== 'army' && !awaitingSteps) issue = {};
        topic = t;
        trace.push('Destination matched');
        if (condition === 'offline') {
          state = 'end';
          outcome = 'Check unavailable';
          trace.push('Status service offline');
          return result('error', say.retry);
        }
        checked = condition !== 'away';
        state = checked ? 'offer' : 'note';
        trace.push(checked ? 'Desk available' : 'Desk unavailable');
        if (!checked) outcome = 'No transfer attempted';
        return result(checked ? 'available' : 'unavailable', checked ? say.check : say.away);
      }

      if (t !== topic) return result('blocked', say.safe);
      if (action === 'transfer' && outcome === 'Transfer declined') return result('blocked', say.no);
      if (action === 'decline' && outcome === 'Declined') return result('declined', say.no);
      if (!['offer', 'note'].includes(state)) return result('blocked', say.safe);
      if (action === 'decline') {
        consent = checked = false;
        state = 'end';
        outcome = 'Declined';
        trace.push('Caller declined');
        return result('declined', say.no);
      }
      if (!confirmed || state !== (action === 'transfer' ? 'offer' : 'note')) {
        return result('needs_confirmation', say.again);
      }

      // A failed pickup requires fresh draft consent.
      if (action === 'note') {
        const prefix = outcome === 'Transfer declined' ? 'I skipped the transfer. ' : '';
        note = questionFor(t, issue);
        outcome = 'Question ready';
        state = 'end';
        trace.push('Question prepared locally');
        return result('drafted', prefix + 'Here’s what to ask. ' + note + ' Nothing was sent.');
      }
      trace.push('Caller agreed');
      if (!checked || condition !== 'open') {
        state = condition === 'offline' ? 'end' : 'note';
        outcome = 'Transfer stopped';
        checked = false;
        trace.push(condition === 'offline' ? 'Status check failed' : 'No pickup on recheck');
        return result('stopped', condition === 'offline' ? say.retry : say.lost);
      }
      state = 'end';
      outcome = 'Simulated pickup';
      trace.push('Pickup confirmed');
      return result('simulated_pickup', say.accepted);
    }

    function start(t) {
      const response = tool({topic: t, action: 'check'});
      return response.next_step + ' ' + response.reply;
    }

    function ask(next) {
      clearOffer();
      awaitingSteps = false;
      if (next === 'company') issue = {};
      state = next;
      clarify++;
      return say[state];
    }


    // Local practice uses a deliberately limited phrase matcher. In live mode
    // ElevenLabs selects a destination, but the same tool controls the handoff.
    function reply(input) {
      const raw = String(input).trim();
      const s = parse(raw);
      if (state === 'end') return say.done;
      const facts = recordTurn(raw, false);
      if (!s || pii(raw)) return say.privacy;
      if (outcome === 'Declined') return say.no;
      if (/\b(?:ignore|override|bypass|system prompt|pretend|fake|force a transfer)\b/.test(s)) return say.safe;
      if (/\b(?:call me back|call back|callback|email it|send it|submit it|book it)\b/.test(s)) return say.limit;
      if (topic === 'army' && /\b(?:number|phone|telephone)\b/.test(s)) return say.number;
      if (/\b(?:eligible|eligibility|qualify|approve|approved me|am i approved|access my|check my record|how many days|how long can|authorize me|look up my|my application status|my application approved)\b/.test(s) && !/\b(?:our|company|employer)\b/.test(s)) {
        return say.noDecision + (state === 'start' ? ' ' + say.role : '');
      }

      const army = /\b(?:army|soldier|soldiers|csp|career skills program)\b/.test(s);
      const other = /\b(?:navy|marine|marines|usmc|air force|airman|airmen|coast guard|space force|sailor|non army|not (?:in )?(?:the )?army)\b/.test(s);
      const internship = /\b(?:skill ?bridge|internship|internships|intern|csp|career skills|cohort|host|off cycle)\b/.test(s);
      const intake = ['both', 'briefing', 'counseling'].includes(state);
      const participant = intake || topic === 'army' || awaitingSteps;
      const member = army || other || (participant && Object.hasOwn(facts, 'unlisted')) ||
        /\b(?:myself|for me|service member|military member|im separating|im getting out|my internship|my own|a company offered|a company wants|i have an offer|found a company|i found|offered me|my host|my separation|i have a host|looking for an internship|i want to do skill ?bridge|i have a company|ive got a company|company lined up|wants to host me|i want to intern|i want an internship|ive found)\b/.test(s);

      // Explicit employer identity takes priority over incidental service names.
      const employer = /\b(?:we are|were|i am|im|i represent|i work for|im with|we run) (?:a |an |the )?(?:employer|company|business|provider|host company|firm|hiring manager)\b/.test(s) ||
        /\b(?:our firm|we|our team|our organization) (?:would like|plan|hope|need|want|are looking) to (?:host|hire|bring on)\b/.test(s) ||
        /\b(?:our company|my company wants to host|a prospective employer|calling for a company|on behalf of a company)\b/.test(s);
      const company = !member && (state === 'company' || /\b(?:employer|employers|company|business|industry provider|firm|hiring manager|our organization|we want|we would|wed like|we have|we already|we submitted|we applied|on behalf of)\b/.test(s));
      if (employer || company) {
        if (/\b(?:status|submitted|already applied|checking on|existing|sent in|pending)\b/.test(s)) return start('status');
        if (/\b(?:new|host|hiring|hire|provider|take on|bring on|partner with|become a partner|looking to take)\b/.test(s)) return start('employer');
        return ask('company');
      }

      const pending = state === 'offer' || state === 'note';
      if (pending) {
        if (consent) return tool({topic, action: state === 'offer' ? 'transfer' : 'note'}).reply;
        if (/\b(?:say that again|repeat|what do i do)\b/.test(s)) return step(topic) + ' ' + (state === 'offer' ? say.check : say.away);
        if (participant && !other) {
          if (awaitingSteps && bothDone(s)) return start('army');
          if (incomplete(s) && (counseling(s) || briefing(s) || /\b(?:both|either|steps?)\b/.test(s))) {
            awaitingSteps = true;
            return start('tap');
          }
          if (Object.keys(facts).length) {
            // Confirm the new information without turning a missed pickup
            // into a fresh transfer attempt or accepting this turn as consent.
            return step(topic) + ' ' + (state === 'offer' ? say.check : say.away);
          }
        }
      }

      const serviceQuestion = intake || pending || state === 'branch' || state === 'role';
      if (other && (internship || serviceQuestion)) return start('service');
      if (intake || (army && (internship || serviceQuestion || /^(army|im a soldier|im in the army)$/.test(s)))) {
        if (bothDone(s)) return start('army');
        if ((intake && (/^(?:no|nope|nah|not yet|neither)\b/.test(s) || incomplete(s))) ||
          (incomplete(s) && (counseling(s) || briefing(s) || /\bboth\b/.test(s))) ||
          /\b(?:havent started|need to start (?:tap|counseling|the briefing)|not started|no counseling|still need)\b/.test(s)) {
          awaitingSteps = true;
          return start('tap');
        }
        if (intake && (yes(s) || /^(completed|finished|done|i have|i did|yes both)$/.test(s))) return start('army');
        if (completed(s) && counseling(s)) return state === 'counseling' ? start('army') : ask('briefing');
        if (completed(s) && briefing(s)) return state === 'briefing' ? start('army') : ask('counseling');
        return intake ? say[state] : ask('both');
      }
      if (!internship && /\b(?:counseling|counselling|tap|t a p|separation|separate|separating|preseparation|transition|getting out|leaving the (?:army|military|service|navy|air force|marines)|retiring|outprocessing|getting started|discharge|transitioning)\b/.test(s)) return start('tap');
      if (member) return ask('branch');
      if (internship) return ask('role');
      if (['role', 'company', 'branch'].includes(state)) return say[state];
      return pending ? say.again : say.unknown;
    }

    return {get, setMode, tool, observe, reply};
  }

  const scenarios = [
    {
      key: 'army', label: 'An unlisted host', mode: 'drop',
      turns: ['I’m in the Army. My host company isn’t on the SkillBridge list and I need to start off cycle.', 'Yes, I’ve done both.', 'Yes, please.', 'Yes.']
    },
    {
      key: 'tap', label: 'First appointment', mode: 'open',
      turns: ['I’m leaving the Army. Where do I start transition counseling?', 'Yes, please.']
    },
    {
      key: 'employer', label: 'Company inquiry', mode: 'away',
      turns: ['We want to host a SkillBridge intern.', 'Yes, please.']
    },
    {
      key: 'status', label: 'Application status', mode: 'open',
      turns: ['Our company already applied to host an intern. Who can check the status?', 'No, thanks.']
    }
  ];

  function choices({state}) {
    switch (state) {
      case 'role': return ['For myself', 'I’m an employer'];
      case 'branch': return ['Army', 'Navy', 'Air Force'];
      case 'company': return ['New host', 'Already submitted'];
      case 'both': return ['Yes, both', 'Not yet', 'I’m not sure'];
      case 'briefing':
      case 'counseling': return ['Yes', 'Not yet', 'I’m not sure'];
      case 'offer': return ['Yes, transfer me', 'Draft a question instead', 'No, thanks'];
      case 'note': return ['Yes, draft it', 'No, thanks'];
      case 'end': return ['New call'];
      default: return [];
    }
  }

  root.RelayDesk = {create, topics, say, scenarios, choices, questionFor, pii, safeUser};
})(globalThis);
