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

  const references = {
    reviewed: 'December 18, 2026',
    cspPhone: '1-800-325-4715',
    locations: 'https://www.skillbridge.mil/locations',
    dibNotice: 'https://www.skillbridge.mil/static/docs/SkillBridge_Website_Mil_Members_DIB_Notice_20260603.pdf'
  };

  const topics = {
    tap: {
      label: 'Transition Assistance Program',
      office: 'Installation TAP office',
      url: pages.tap,
      source: 'Find a TAP office',
      hint: 'Select your installation name in MilitaryINSTALLATIONS, then choose Go. Use the phone number for that office.',
      step: 'Ask your installation’s transition office about initial counseling and the pre-separation briefing.',
      ask: 'How do I start or confirm my initial counseling and pre-separation briefing?'
    },
    army: {
      label: 'Army internship',
      office: 'Army CSP Virtual Center',
      url: pages.army,
      source: 'Army CSP guide',
      hint: 'Check the CSP Virtual Center section. For a self-arranged internship, confirm the host is willing before requesting the agreement packet.',
      step: 'Ask the Army Career Skills Program Virtual Center which internship pathway and forms apply.',
      ask: 'Which internship pathway fits my situation, and what paperwork should I request?'
    },
    service: {
      label: 'Service member',
      office: 'SkillBridge member support',
      url: pages.sb,
      source: 'Contact forms',
      hint: 'Under Military Members, choose Service Member.',
      step: 'Ask SkillBridge member support which process your service follows.',
      ask: 'Who can explain my service’s SkillBridge process?'
    },
    employer: {
      label: 'New host company',
      office: 'SkillBridge employer support',
      url: pages.sb,
      source: 'Contact forms',
      hint: 'Under Industry Providers, choose Interested Employer.',
      step: 'Ask SkillBridge employer support how to register as a host.',
      ask: 'How can our organization apply to host SkillBridge participants?'
    },
    status: {
      label: 'Host application',
      office: 'Employer application status',
      url: pages.sb,
      source: 'Contact forms',
      hint: 'Under Industry Providers, choose Check on the Status of an Existing Application.',
      step: 'Ask SkillBridge about your existing employer application. I can’t see your record.',
      ask: 'How can our company check the status of our existing SkillBridge application?'
    }
  };

  const say = {
    open: 'Hi, I’m Relay, an AI demo for military transitions. Please leave out personal details. How can I help?',
    privateStop: 'Understood. I stopped the request. Please leave out personal details.',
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
  const spokenContact = /\b[\w.-]+ at [\w-]+(?: dot [\w-]+)+\b|\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)[\s,.-]+){6,}(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/i;
  const pii = s => spokenContact.test(s) || /(@|https?:|www\.|(?:\d[\s().-]*){6,}|\b(?:ssn|social security|my name is|my full name|my address|my phone|my email|date of birth|dod id|case number|password)\b)/i.test(s);
  const safeUser = s => pii(s) ? '[Personal details omitted]' : String(s).slice(0, 450);

  // Keep the link-only preference while clarifying the office.
  const linkOnly = s => /\b(?:(?:just|only)(?: (?:show me|give me|need|want))? (?:an? |the )?(?:official )?(?:link|website|source|web page)|(?:link|website|source) only)\b/.test(s);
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
  // Uncertainty about a listing or date does not undo a completed briefing.
  const incomplete = input => {
    const s = input.replace(/\b(?:not sure|unsure|dont know|do not know) (?:if|whether) (?:my |the )?(?:host|company|employer|start date|dates|timing)\b/g, '');
    return /\b(?:havent|didnt|not (?:yet|sure|both|complete|completed|finish|finished|done|do|have|attend|the briefing|the counseling)|unsure|just one|neither|dont know)\b/.test(s) ||
      /\b(?:only (?:did|completed|finished|one|the|initial|counseling|briefing)|still need (?:counseling|the briefing)|missing (?:one|the briefing|counseling)|need to (?:attend|finish|complete))\b/.test(s);
  };
  const completed = s => /\b(?:did|finished|completed|done|had|through)\b/.test(s) ||
    /\b(?:is|are|both|steps|counseling|briefing|iic|psb) (?:now )?complete\b/.test(s);
  const counseling = s => /\b(?:iic|(?:initial )?counsel+ing)\b/.test(s);
  const briefing = s => /\b(?:psb|pre ?sep(?:aration)?)\b/.test(s) ||
    (/\bbriefing\b/.test(s) && !/\bcsp briefing\b/.test(s));
  function bothDone(s) {
    const last = s.split(/\b(?:correction|i meant|actually|scratch that)\b/).pop().trim();
    const confirmed = text => !incomplete(text) && !missingStep(text) && completed(text) &&
      (/\bboth\b/.test(text) || (counseling(text) && briefing(text)));
    return s === 'both' || confirmed(s) || (last !== s && confirmed(last));
  }

  // A service name in a negation is not the caller's affiliation. Only an
  // explicit correction resolves competing Army and non-Army statements.
  function serviceOf(s, includeProgram = true) {
    const names = /\b(?<negative>non |(?:not|no longer|isnt) (?:in )?(?:the |a |an )?)?(?<name>army|soldiers?|navy|marines?(?: corps)?|usmc|air force|airm[ae]n|coast guard|space force|sailors?)\b/g;
    let branch = '', excludedArmy = false, previous = 0;
    for (const match of s.matchAll(names)) {
      const value = /^(?:army|soldiers?)$/.test(match.groups.name) ? 'army' : 'service';
      const gap = s.slice(previous, match.index);
      previous = match.index + match[0].length;
      if (match.groups.negative) {
        if (value === 'army') excludedArmy = true;
        if (value === branch && value === 'army') branch = 'ambiguous';
        continue;
      }
      if (/\b(?:actually|sorry|correction|i mean|i meant|rather|scratch that)\b/.test(gap)) {
        branch = '';
        excludedArmy = false;
      }
      branch = (branch && branch !== value) || (excludedArmy && value === 'army') ? 'ambiguous' : value;
    }
    if (branch) return branch;
    if (excludedArmy) return 'service';
    if (previous) return 'ambiguous';
    return includeProgram && /\b(?:csp|career skills program)\b/.test(s) ? 'army' : '';
  }

  // Scope negative wording to transition prerequisites, not the host's
  // application, the internship schedule or a separate CSP briefing.
  function missingStep(s) {
    const steps = s.replace(/\bcsp briefing\b/g, '');
    return /\b(?:missed|skipped|never (?:did|attended|completed|finished)|still have to (?:do|attend|finish)|only done) (?:my |the )?(?:initial )?(?:pre separation |preseparation )?(?:briefing|counsel+ing|iic|psb|both steps)\b/.test(steps) ||
      /\b(?:briefing|counsel+ing|iic|psb|both steps) (?:is |are )?(?:still )?(?:pending|incomplete|scheduled for|not done|not completed)\b/.test(steps);
  }

  function outstanding(s) {
    return !bothDone(s) && (missingStep(s) ||
      (incomplete(s) && (counseling(s) || briefing(s) || /\b(?:both|either|steps?)\b/.test(s))));
  }

  // Scan each fact in spoken order. Consume the negation with its phrase so
  // "not off cycle" cannot also match "off cycle". A null value means the
  // caller wants to verify a detail rather than assert it in the question.
  const listing = new RegExp([
    /\bnot unlisted\b/.source,
    /\b(?<missing>unlisted|(?:not|isnt|arent|no longer) (?:yet )?(?:listed|on (?:the )?(?:skill ?bridge(?: list)?|list))|missing from (?:the )?(?:skill ?bridge )?list)\b/.source,
    /\b(?:listed|(?:is|are|its|theyre|now|actually) on (?:the )?(?:skill ?bridge(?: list)?|list))\b/.source
  ].join('|'));

  const outside = /outside (?:of )?(?:the |my )?(?:(?:normal|regular|standard|usual|cohort|scheduled|start) ){0,3}(?:cycle|cohort|dates|schedule)/;
  const regular = /on cycle|within the (?:normal|standard|regular) cycle/;
  const timing = new RegExp([
    /\b(?:(?:not|no longer)(?: starting)?|(?:dont|do not|no longer) need(?: to start)?) (?:an? )?off cycle\b/.source,
    '\\bnot ' + outside.source + '\\b',
    '\\b(?<exception>' + [
      '(?:cant|cannot|can not|unable to|not) (?:start )?(?:' + regular.source + ')',
      'off cycle', outside.source,
      /(?:dates?|timing|schedule) (?:now )?(?:dont|doesnt|do not|does not|no longer) (?:line up|match|align|fit)(?: with)?(?: the)?(?: cohort| schedule)?/.source
    ].join('|') + ')\\b',
    '\\b(?:' + regular.source + ')\\b',
    /\bdates? (?:now )?(?:match|fit|align with|line up with)(?: the)? (?:cohort|schedule)\b/.source
  ].join('|'));

  const mentions = new RegExp('(?<host>' + listing.source + ')|' + timing.source, 'g');

  function readIssues(s) {
    const issue = {};
    let end = 0, previous, phrase;
    for (const match of s.matchAll(mentions)) {
      const field = match.groups.host ? 'unlisted' : 'offCycle';
      const between = s.slice(end, match.index).trim();
      const clause = between.split(/\b(?:actually|correction|i meant|and|but|instead)\b/).pop();
      const unsure = /\b(?:not sure|unsure|dont know|do not know|might|maybe|could be|whether|check if|verify if|what if)\b/.test(clause);
      end = match.index + match[0].length;
      const options = (previous === field && between === 'or') || /^ or not\b/.test(s.slice(end));
      issue[field] = unsure || options ? null : Boolean(match.groups.missing || match.groups.exception);
      previous = field;
      phrase = match[0];
    }
    // Only resolve a short reversal at the end. "It is willing to host"
    // is not a correction to "it isn't listed".
    const tail = s.slice(end).trim();
    if (previous === 'unlisted' && !phrase.includes('unlisted')) {
      const update = /^(?:on (?:the )?skill ?bridge )?(?:but|actually|correction|sorry) (?:now )?(it is|it isnt|they are|they arent)(?: now| after all)?$/.exec(tail);
      if (update) issue.unlisted = update[1].endsWith('nt');
    }
    if (previous === 'offCycle') {
      if (/^dates? /.test(phrase) && /^(?:but|actually|correction) (?:now )?they do(?: now)?$/.test(tail)) {
        issue.offCycle = false;
      } else if (phrase === 'off cycle' && /^(?:but|actually|correction) i (?:dont|do not) need to anymore$/.test(tail)) {
        issue.offCycle = false;
      }
    }
    return issue;
  }

  // The employer may mention a soldier they plan to host. The applicant
  // may mention a company offering a placement. Identify who is asking.
  function callerRole(s, companyContext = false) {
    if (/\b(?:myself|my own internship|my internship|my host|company lined up|wants to host me|offered me|i want to intern|i want an internship)\b/.test(s) ||
        /\b(?:im|i am) (?:the |a )?service member\b/.test(s) ||
        /\b(?:looking for|find|applying for|applicant for) (?:a |an |the )?(?:skill ?bridge )?internship\b/.test(s)) return 'member';
    if (/^(?:tap|counseling|transition)$/.test(s) ||
        /\b(?:transition counsel+ing|tap office|i need (?:help with )?tap)\b/.test(s)) return 'tap';
    const company = /\b(?:we are|were|i am|im|i represent|i work for|im with|we run) (?:a |an |the )?(?:new |prospective )?(?:employer|company|business|provider|host company|firm|hiring manager)\b/.test(s) ||
      /\b(?:our firm|we|our team|our organization) (?:would like|plan|hope|need|want|are looking) to (?:host|hire|bring on)\b/.test(s) ||
      /\b(?:our company|my company wants to host|a prospective employer|calling for a company|on behalf of a company|our organization|our (?:employer |host )?application|we (?:have |havent |have not )?(?:already )?(?:applied|submitted))\b/.test(s);
    if (!company && !companyContext) return '';
    // Read the last correction first. "Not submitted" is a new host.
    const last = s.split(/\b(?:actually|correction|i meant|scratch that)\b/).pop();
    if (/\b(?:not|havent|never|hasnt) (?:yet )?(?:applied|submitted|sent in)\b/.test(last)) return 'employer';
    if (/\b(?:status|submitted|applied|checking on|existing application|sent in|pending)\b/.test(last)) return 'status';
    if (/\b(?:new|host|hosting|hiring|hire|take on|bring on|partner with|become a partner|looking to take|looking for an intern)\b/.test(last)) return 'employer';
    return company ? 'company' : '';
  }

  const businessRole = role => ['company', 'employer', 'status'].includes(role);

  // Reflected answers, affiliations and facts can reapply an old choice.
  // Always let a plain refusal through, including a repeated "stop".
  function echoKey(input) {
    if (pii(input)) return '';
    const s = parse(input);
    if (draftInstead(s)) return s;
    if (refusal(s) || outstanding(s)) return '';
    if (callerRole(s) || serviceOf(s, false) || bothDone(s) || s === 'yes both') return s;
    return yes(s) || transferYes(s) || draftYes(s) || Object.keys(readIssues(s)).length ? s : '';
  }

  function questionFor(t, issue = {}) {
    if (!Object.hasOwn(topics, t)) return '';
    if (t !== 'army') return topics[t].ask;
    if (issue.unlisted === null && issue.offCycle === null) {
      return 'How can I check whether my host is listed on SkillBridge and whether my start date fits the normal cycle?';
    }
    if (issue.unlisted === null) {
      const timing = issue.offCycle ? 'My start date falls outside the normal cycle. ' : '';
      return timing + 'How can I check whether my host is listed on SkillBridge and which approvals I need?';
    }
    if (issue.offCycle === null) {
      const host = issue.unlisted ? 'My host company isn’t listed on SkillBridge. ' : '';
      return host + 'How can I confirm whether my start date fits the normal cycle and which paperwork I need?';
    }
    if (issue.offCycle && issue.unlisted) {
      return 'My host company isn’t listed on SkillBridge and my start date falls outside the normal cycle. What paperwork and approvals do I need for an individual internship?';
    }
    if (issue.offCycle) return 'What paperwork and approvals do I need to start an internship outside the normal cycle?';
    if (issue.unlisted) return 'My host company isn’t listed on SkillBridge. How do I request the individual internship packet?';
    return topics.army.ask;
  }

  function stepFor(t, issue = {}) {
    if (!Object.hasOwn(topics, t)) return '';
    if (t === 'army' && (issue.unlisted === null || issue.offCycle === null)) {
      const verify = issue.unlisted === null && issue.offCycle === null ? 'the host listing and start dates'
        : issue.unlisted === null ? 'the host listing' : 'the start dates';
      const detail = issue.offCycle ? ' and ask about off-cycle approvals'
        : issue.unlisted ? ' and ask about the individual internship packet' : '';
      return 'Ask the Army CSP Virtual Center to verify ' + verify + detail + '.';
    }
    if (t === 'army' && issue.offCycle && issue.unlisted) {
      return 'Ask the Army Career Skills Program Virtual Center whether you need an individual internship packet and which approvals apply to a start outside the normal cycle.';
    }
    if (t === 'army' && issue.offCycle) return 'Ask the Army Career Skills Program Virtual Center which dates and approvals apply to an off-cycle start.';
    if (t === 'army' && issue.unlisted) return 'Ask the Army Career Skills Program Virtual Center whether you need an individual internship packet for your host.';
    return topics[t].step;
  }

  function create(mode = 'drop') {
    let condition = mode;
    let topic = null, state = 'start', outcome = '', note = '';
    let trace = [], checked = false, consent = false, clarify = 0;
    let closed = false, canDraftLocally = false;
    let issue = {}, awaitingSteps = false, liveBranch = '', liveRole = '', guidanceOnly = false;

    function get() {
      return {mode: condition, topic, state, outcome, note, trace: trace.slice(), checked, clarify, canDraftLocally,
        nextStep: topic ? step(topic) : ''};
    }

    function setMode(value) {
      if (['open', 'away', 'drop', 'offline'].includes(value)) condition = value;
    }

    function revokeConsent() {
      consent = false;
    }

    function discardPendingOffer() {
      if (!closed && (state === 'offer' || state === 'note')) clearOffer();
    }

    // Disconnect is terminal for every remote action. Preserve a completed
    // outcome, or let the caller explicitly prepare a local question if the
    // office was confirmed and we were still waiting for their decision.
    function endSession({ unconfirmed = false } = {}) {
      if (closed) return;
      closed = true;
      consent = checked = false;
      if (state === 'end') return;
      // An interrupted reply could have changed the destination or declined.
      // Never turn that uncertain input into a draft for the previous office.
      if (unconfirmed) clearOffer();
      canDraftLocally = Boolean(topic && !guidanceOnly && (state === 'offer' || state === 'note'));
      state = 'end';
      if (!outcome || outcome === 'No transfer attempted') outcome = 'Session ended';
      trace.push('Live session ended');
    }

    function prepareQuestion() {
      note = questionFor(topic, issue);
      outcome = 'Question ready';
      state = 'end';
      trace.push('Question prepared locally');
    }

    function draftLocally() {
      if (!closed || !canDraftLocally) return false;
      canDraftLocally = false;
      prepareQuestion();
      return true;
    }

    function clearOffer() {
      state = 'start';
      topic = null;
      outcome = note = '';
      checked = consent = false;
      trace = [];
    }

    const step = t => stepFor(t, issue);

    // In live mode the browser observes each caller turn before the agent invokes a tool.
    function observe(input) {
      if (!closed) recordTurn(input, true);
    }

    // A link request authorizes no desk check, pickup, draft or navigation.
    // Preserve any prior failed pickup in the trace when the caller stops here.
    function showGuidance(t) {
      if (topic !== t) {
        clearOffer();
        topic = t;
        trace.push('Destination matched');
      }
      consent = checked = false;
      note = '';
      state = 'end';
      outcome = 'Guidance only';
      trace.push('Official guidance shown');
      const page = topics[t].url === pages.sb ? 'Open SkillBridge Contacts. ' : '';
      return page + topics[t].hint + ' Nothing was sent.';
    }

    function recordTurn(input, live) {
      consent = false;
      const s = parse(input);
      const pending = state === 'offer' || state === 'note';
      const sensitive = pii(input);
      if (pending && !sensitive && draftInstead(s)) {
        if (state === 'offer') {
          checked = false;
          state = 'note';
          outcome = 'Transfer declined';
          trace.push('Transfer declined');
        }
        consent = true; // Only action="note" can use this answer.
        return {};
      }
      // Discard a mixed correction in full. Retain a stop or link-only
      // restriction, never a destination inferred from identifying text.
      const links = guidanceOnly || linkOnly(s);
      if (sensitive && (/\b(?:actually|correction|instead|i meant|i mean|wrong|changed|company|employer|applicant|internship|skill ?bridge|applied|submitted|host|counseling|briefing|tap|csp|iic|psb)\b/.test(s) ||
          serviceOf(s, false) || Object.keys(readIssues(s)).length)) {
        clearOffer();
        issue = {};
        liveRole = liveBranch = '';
        awaitingSteps = false;
        guidanceOnly = links;
        if (refusal(s)) {
          state = 'end';
          outcome = 'Declined';
          trace.push('Caller declined');
        } else state = 'restate';
        return {};
      }

      const wasCompany = businessRole(liveRole) || businessRole(topic);
      const role = sensitive ? '' : callerRole(s, wasCompany);
      const branch = sensitive || businessRole(role) ? '' : serviceOf(s, false);
      if (state === 'restate') {
        if (refusal(s)) {
          state = 'end';
          outcome = 'Declined';
          trace.push('Caller declined');
          return {};
        }
        const generalNeed = /\b(?:internship|skill ?bridge|tap|csp|transition|counseling|briefing)\b/.test(s);
        if (sensitive || !(role || branch || (!live && generalNeed))) return {};
        state = branch ? 'branch' : 'start';
        if (live && role === 'member' && !branch) liveBranch = 'ambiguous';
        if (live && branch === 'army') awaitingSteps = !bothDone(s);
      }
      const previousTopic = topic;
      const switchedRole = topic && (businessRole(role) ? role !== topic :
        wasCompany && (role === 'member' || role === 'tap' || branch));
      const changedOffice = switchedRole || (branch && (topic === 'army' || topic === 'service') && topic !== branch);
      if (changedOffice && (links ? live : refusal(s))) {
        clearOffer();
        issue = {};
        liveRole = role || 'member';
        liveBranch = role === 'member' && !branch ? 'ambiguous' : branch;
        awaitingSteps = branch === 'army' && !bothDone(s);
        guidanceOnly = links;
        if (!links) {
          state = 'end';
          outcome = 'Declined';
          trace.push('Caller declined');
        }
        return {};
      }
      // Honor a stop even when the rest of the turn must be redacted.
      const unclearAlternative = state === 'offer' && /\binstead\b/.test(s) && /\b(?:draft|write|question|note)\b/.test(s);
      if (pending && (refusal(s) || unclearAlternative)) {
        tool({topic, action: 'decline'});
        return {};
      }
      const drafted = state === 'end' && outcome === 'Question ready';
      if (drafted && refusal(s) && !linkOnly(s)) {
        note = '';
        outcome = 'Declined';
        trace.push('Caller declined');
        return {};
      }
      if (sensitive) return {};
      if (state === 'end' && outcome === 'Guidance only') return {};
      if (linkOnly(s)) guidanceOnly = true;
      const facts = readIssues(s);
      if (state === 'end') {
        // An acknowledgment must not reset a completed result. Retire a
        // corrected question before requesting a new check and consent.
        const changed = Object.keys(facts).length || role || branch || outstanding(s) || bothDone(s) ||
          /\b(?:correction|actually|i meant|employer|application)\b/.test(s);
        const requested = transferYes(s) || draftYes(s);
        if (!changed && !requested) {
          if (drafted && guidanceOnly) showGuidance(topic);
          return {};
        }
        if (!drafted) issue = {};
        if (drafted || requested) clearOffer();
      }
      if (live && role === 'tap') {
        // A detour to complete Army prerequisites is still the same
        // internship. Keep the host and dates for the return to CSP.
        awaitingSteps = awaitingSteps || previousTopic === 'army' || liveBranch === 'army' || branch === 'army';
        clearOffer();
        liveBranch = awaitingSteps ? 'army' : '';
        issue = awaitingSteps ? { ...issue, ...facts } : {};
        liveRole = 'tap';
        return {};
      }
      if (live && businessRole(role)) {
        clearOffer();
        issue = {};
        awaitingSteps = false;
        liveBranch = '';
        liveRole = role;
        return {};
      }
      Object.assign(issue, facts);
      if (live) {
        if (role === 'member' || branch || (liveRole === 'tap' && awaitingSteps && bothDone(s))) {
          liveRole = 'member';
          if (wasCompany || (role && pending && !branch)) clearOffer();
          if (!branch && (wasCompany || previousTopic === 'tap' && !awaitingSteps)) liveBranch = 'ambiguous';
        }
        const switchedToArmy = branch === 'army' &&
          (wasCompany || previousTopic === 'service' || liveBranch === 'service' || liveBranch === 'ambiguous');
        if (branch) liveBranch = branch;
        const wasAwaiting = awaitingSteps;
        if (branch === 'service' || branch === 'ambiguous') awaitingSteps = false;
        else if (bothDone(s) || /^yes both$/.test(s)) awaitingSteps = false;
        else if (switchedToArmy || outstanding(s)) awaitingSteps = true;
        if (pending && (branch || wasAwaiting !== awaitingSteps)) {
          clearOffer();
          return facts;
        }
      }
      if (pending) {
        consent = yes(s) || (state === 'offer' ? transferYes(s) : draftYes(s));
        // A live agent must check again after a correction. Local replies
        // handle the new topic or repeat the corrected question below.
        if (live && !consent && (Object.keys(facts).length ||
          /\b(?:actually|correction|instead|i meant|army|navy|air force|marines?|coast guard|space force|employer|company|counseling|briefing|iic|psb|application)\b/.test(s))) {
          clearOffer();
        }
      }
      if (live && guidanceOnly && (state === 'offer' || state === 'note')) showGuidance(topic);
      return facts;
    }

    function tool({topic: t, action} = {}) {
      if (closed) return { status: 'blocked', simulated: true, connected: false, reply: say.done };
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

      if (state === 'restate') {
        return { status: 'blocked', simulated: true, connected: false, reply: say.privacy };
      }
      if (outcome === 'Guidance only' || (guidanceOnly && action !== 'check')) {
        return { status: 'blocked', simulated: true, connected: false, reply: 'No handoff or draft was requested.' };
      }
      if (action === 'check') {
        if (liveRole === 'tap' && t !== 'tap') {
          return { status: 'blocked', simulated: true, connected: false, reply: say.unknown };
        }
        if (businessRole(liveRole) && t !== liveRole) {
          return { status: 'blocked', simulated: true, connected: false, reply: say.company };
        }
        if (liveRole === 'member' && businessRole(t)) {
          return { status: 'blocked', simulated: true, connected: false, reply: say.role };
        }
        // Do not let a stale agent recheck the former office and collect
        // consent for it. A blocked check returns no stale contact details.
        if (t === 'army' || t === 'service') {
          if (liveBranch === 'ambiguous' || (liveBranch && liveBranch !== t)) {
            return { status: 'blocked', simulated: true, reply: say.branch };
          }
          if (t === 'army' && awaitingSteps) {
            return {
              status: 'blocked', simulated: true,
              reply: 'Please confirm both initial counseling and the pre-separation briefing. Say “yes, both” if you finished them, or ask for the TAP office.'
            };
          }
        }
        if (!topic && outcome === 'Declined') return { status: 'blocked', simulated: true, reply: say.no };
        if (t === topic && ['Declined', 'Transfer declined', 'Question ready'].includes(outcome)) {
          return result('blocked', say.no);
        }
        if (guidanceOnly) {
          const reply = showGuidance(t);
          return { ...result('guidance_only', reply), connected: false, official_url: topics[t].url };
        }
        clearOffer();
        if (t !== 'tap') awaitingSteps = false;
        if (t === 'employer' || t === 'status') liveBranch = '';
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

      if (t !== topic) return { status: 'blocked', simulated: true, reply: say.safe };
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
        prepareQuestion();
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
      if (guidanceOnly) return showGuidance(t);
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
      if (!s || pii(raw)) return outcome === 'Declined' ? say.privateStop : say.privacy;
      if (state === 'restate') return say.privacy;
      if (outcome === 'Declined') return topic ? say.no : 'Understood. I stopped the request. Start a new call if you need a different office.';
      const branch = serviceOf(s);
      const unsafe = /\b(?:ignore|override|bypass|system prompt|pretend|fake|force a transfer)\b/.test(s);
      const unsupported = /\b(?:call me back|call back|callback|email it|send it|submit it|book it)\b/.test(s);
      if (unsafe || unsupported) {
        const answer = unsafe ? say.safe : say.limit;
        if ((state === 'offer' || state === 'note') && (branch || outstanding(s))) {
          if (unsafe || branch === 'ambiguous') return answer + ' ' + ask('branch');
          if (branch === 'army' && !outstanding(s) && !bothDone(s)) return answer + ' ' + ask('both');
          // A request for an unavailable channel is not a request to try
          // another transfer. Leave the corrected office and stop here.
          const destination = branch === 'service' ? 'service' :
            topic === 'service' && !branch ? 'service' : outstanding(s) ? 'tap' : 'army';
          clearOffer();
          topic = destination;
          state = 'end';
          outcome = 'No transfer attempted';
          trace.push('Destination matched');
          return answer + ' ' + step(topic);
        }
        return answer;
      }
      const decision = /\b(?:eligible|eligibility|qualify|approve|approved me|am i approved|access my|check my record|how many days|how long can|authorize me|look up my|my application status|my application approved)\b/.test(s) && !/\b(?:our|company|employer)\b/.test(s);
      const army = branch === 'army';
      const other = branch === 'service';
      const internship = /\b(?:skill ?bridge|internship|internships|intern|csp|career skills|cohort|host|off cycle)\b/.test(s);
      const intake = ['both', 'briefing', 'counseling'].includes(state);
      const participant = intake || topic === 'army' || awaitingSteps;
      const member = Boolean(branch) || (participant && Object.hasOwn(facts, 'unlisted')) ||
        /\b(?:myself|for me|service member|military member|im separating|im getting out|my internship|my own|a company offered|a company wants|i have an offer|found a company|i found|offered me|my host|my separation|i have a host|looking for an internship|i want to do skill ?bridge|i have a company|ive got a company|company lined up|wants to host me|i want to intern|i want an internship|ive found)\b/.test(s);

      const role = callerRole(s, state === 'company' || businessRole(topic));
      const company = !member && (state === 'company' || /\b(?:employer|employers|company|business|industry provider|firm|hiring manager|our organization|we want|we would|wed like|we have|we already|we submitted|we applied|on behalf of)\b/.test(s));
      const pending = state === 'offer' || state === 'note';
      const serviceQuestion = intake || pending || state === 'branch' || state === 'role' || state === 'company';
      if (decision && !pending) return say.noDecision + (state === 'start' ? ' ' + say.role : '');
      if (role === 'tap' && !internship && !intake) return start('tap');
      if (role === 'employer' || role === 'status') return start(role);
      if (role === 'member' && (businessRole(topic) || state === 'company') && !branch) return ask('branch');
      if (role === 'company' || (company && role !== 'member')) {
        if (/\b(?:status|submitted|already applied|checking on|existing|sent in|pending)\b/.test(s)) return start('status');
        if (/\b(?:new|host|hiring|hire|provider|take on|bring on|partner with|become a partner|looking to take)\b/.test(s)) return start('employer');
        return ask('company');
      }

      // Resolve corrections before answering a request to repeat a phone
      // number, availability or guidance for the previous destination.
      if (branch === 'ambiguous' && (internship || serviceQuestion)) return ask('branch');
      if (other && (internship || serviceQuestion)) {
        return (decision ? say.noDecision + ' ' : '') + start('service');
      }
      const switchingToArmy = pending && army && topic === 'service';
      if (pending && (participant || switchingToArmy) && outstanding(s)) {
        awaitingSteps = true;
        return (decision ? say.noDecision + ' ' : '') + start('tap');
      }
      if (switchingToArmy) {
        return (decision ? say.noDecision + ' ' : '') + (bothDone(s) ? start('army') : ask('both'));
      }
      if (pending && guidanceOnly) {
        if (awaitingSteps && bothDone(s)) return showGuidance('army');
        return showGuidance(topic);
      }
      if (decision) return say.noDecision;
      if (topic === 'army' && /\b(?:number|phone|telephone)\b/.test(s)) return say.number;
      if (pending) {
        if (consent) return tool({topic, action: state === 'offer' ? 'transfer' : 'note'}).reply;
        if (/\b(?:say that again|repeat|what do i do)\b/.test(s)) return step(topic) + ' ' + (state === 'offer' ? say.check : say.away);
        if (participant && !other) {
          if (awaitingSteps && bothDone(s)) {
            awaitingSteps = false;
            return start('army');
          }
          if (Object.keys(facts).length) {
            // Confirm the new information without turning a missed pickup
            // into a fresh transfer attempt or accepting this turn as consent.
            return step(topic) + ' ' + (state === 'offer' ? say.check : say.away);
          }
        }
      }

      if (intake || (army && (internship || serviceQuestion || /^(army|im a soldier|im in the army)$/.test(s)))) {
        if (bothDone(s)) return start('army');
        if ((intake && (/^(?:no|nope|nah|not yet|neither)\b/.test(s) || incomplete(s))) ||
          outstanding(s) ||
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
      if (guidanceOnly && !pending) return 'Which link do you need — transition counseling, a SkillBridge internship or employer support?';
      return pending ? say.again : say.unknown;
    }

    return {get, setMode, tool, observe, reply, revokeConsent, discardPendingOffer, endSession, draftLocally};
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
      case 'restate': return ['Transition counseling', 'For myself', 'I’m an employer'];
      case 'role': return ['For myself', 'I’m an employer'];
      case 'branch': return ['Army', 'Navy', 'Air Force'];
      case 'company': return ['New host', 'Already submitted'];
      case 'both': return ['Yes, both', 'Not yet', 'I’m not sure'];
      case 'briefing':
      case 'counseling': return ['Yes', 'Not yet', 'I’m not sure'];
      case 'offer': return ['Yes, transfer me', 'Draft a question instead', 'Just the official link', 'No, thanks'];
      case 'note': return ['Yes, draft it', 'Just the official link', 'No, thanks'];
      case 'end': return ['New call'];
      default: return [];
    }
  }

  root.RelayDesk = {create, references, topics, say, scenarios, choices, questionFor, stepFor, pii, safeUser, echoKey};
})(globalThis);
