(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const D = RelayDesk;
  const review = RelayComparison;
  const icons = {
    play: 'M6 4v16l14-8Z',
    head: 'M3 15v-3a9 9 0 1 1 18 0v4m-18-3h4v7H5a2 2 0 0 1-2-2Zm18 0h-4v7h2a2 2 0 0 0 2-2Z',
    reset: 'M3 11a9 9 0 1 1 2 7M3 4v7h7',
    mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6',
    send: 'M12 20V4M5 11l7-7 7 7',
    save: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
    help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 5 2l-2 2v1M12 17v.2',
    open: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12l3 3 5-6',
    away: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z',
    drop: 'M2 7h9a5 5 0 0 1 5 5v6m-5-5 5 5 5-5M3 17h4',
    offline: 'M3 3l18 18M3 9a14 14 0 0 1 3-2m4-1a16 16 0 0 1 11 3M6 13a10 10 0 0 1 4-2m6 0 2 2m-8 4a3 3 0 0 1 4 0M12 20v.1',
    vol: 'M3 9h4l5-5v16l-5-5H3ZM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14',
    mute: 'M3 9h4l5-5v16l-5-5H3ZM16 9l6 6m0-6-6 6',
    right: 'M5 12h14m-6-6 6 6-6 6',
    stop: 'M6 6h12v12H6Z'
  };

  function icon(name) {
    const fill = ['play', 'stop'].includes(name) ? 'currentColor' : 'none';
    return '<svg viewBox="0 0 24 24" fill="' + fill + '" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + icons[name] + '"/></svg>';
  }
  document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });

  const conditions = {
    drop: ['Steps away', 'The desk is open at first. The counselor steps away before pickup.'],
    open: ['Available', 'The counselor can answer. Relay still needs your permission to transfer.'],
    away: ['After hours', 'No counselor is available. Relay offers to draft a question instead.'],
    offline: ['Status offline', 'The staffing check fails. Relay gives a verified source and stops.']
  };
  const help = 'Use fictional details. No calls, bookings or messages leave the practice desk.';
  const liveHost = location.hostname === '127.0.0.1' && location.protocol === 'http:' && location.pathname === '/';
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const setText = (id, text) => {
    const el = $(id);
    if (el.textContent !== text) el.textContent = text;
  };
  const status = text => setText('state', text);

  let selected = 'drop', desk = D.create(selected);
  let epoch = 0, running = false, muted = false, playing = false;
  let timer = null, startTime = null, mic = null;
  let session = null, connecting = false, talking = false, channel = 'Practice';
  let hiddenEnd = false, liveController = null, ending = false, sampleTurn = 0, awaitingReply = false;
  let editVersion = 0, excludedChanges = false;
  const liveHelp = 'Microphone live. Switching tabs or apps ends voice. Use fictional details only.';
  const pendingHelp = 'Send or clear your reply. Transfers and drafts are paused. The microphone is still live.';
  const hasEdit = () => Boolean($('caller').value.trim());

  function startTimer() {
    if (timer || startTime) return;
    startTime = Date.now();
    timer = setInterval(() => {
      const t = Math.floor((Date.now() - startTime) / 1000);
      const pad = n => String(n).padStart(2, '0');
      setText('clock', pad(Math.floor(t / 60)) + ':' + pad(t % 60));
    }, 500);
  }

  function stopTimer() {
    clearInterval(timer);
    timer = null;
  }

  // Never ask the browser for its default voice. That can be a remote service.
  let cancelSpeech = null, speechFailed = false;
  function localVoices() {
    try {
      if (!window.SpeechSynthesisUtterance) return [];
      return window.speechSynthesis.getVoices().filter(voice =>
        voice.localService === true && /^en(?:[-_]|$)/i.test(voice.lang));
    } catch {
      return [];
    }
  }

  function stageNote() {
    if (ending) return 'Ending voice. Check that the microphone turns off.';
    if (session || connecting) return 'Private ElevenLabs session · Simulated desks only';
    if (channel === 'Live') return 'Live session ended. Choose New call to practice locally.';
    if (muted) return 'Local speech muted. Follow the transcript below.';
    if (speechFailed || !localVoices().length) return 'Local English speech unavailable. Follow the transcript below.';
    return running ? 'Sample call · On-device speech' : 'Practice with an English voice on this device.';
  }
  window.speechSynthesis?.addEventListener?.('voiceschanged', () => setText('stageNote', stageNote()));

  async function speak(text, sample = false, caller = false) {
    const turn = epoch;
    const voices = localVoices();
    const voice = (caller && voices[1]) || voices[0];
    const duration = Math.max(1100, Math.min(8000, text.length * 42));
    const pause = () => sample ? wait(duration) : Promise.resolve();
    if (document.hidden || muted || !voice || speechFailed) return pause();

    const completed = await new Promise(resolve => {
      let utterance, timeout, done = false;
      function finish(ok, cancel = false) {
        if (done) return;
        done = true;
        clearTimeout(timeout);
        if (utterance) utterance.onstart = utterance.onend = utterance.onerror = null;
        cancelSpeech = null;
        playing = false;
        if (cancel) {
          try { window.speechSynthesis.cancel(); } catch {}
        }
        resolve(ok);
      }
      try {
        utterance = new SpeechSynthesisUtterance(text);
        utterance.voice = voice;
        if (!utterance.voice?.localService) return finish(false);
        utterance.lang = voice.lang;
        utterance.rate = caller ? 0.95 : 1;
        utterance.onstart = () => { if (!done) playing = true; };
        utterance.onend = () => finish(true);
        utterance.onerror = () => finish(false);
        cancelSpeech = () => finish(true, true);
        // Some browsers never emit an end event when blocked or interrupted.
        timeout = setTimeout(() => finish(false, true), Math.min(30000, 3500 + text.length * 120));
        window.speechSynthesis.speak(utterance);
      } catch {
        finish(false, true);
      }
    });
    if (!completed && turn === epoch) {
      speechFailed = true;
      setText('stageNote', stageNote());
      await pause();
    }
  }

  function line(who, text) {
    const item = document.createElement('div');
    item.className = 'line ' + who;
    const label = document.createElement('div');
    label.className = 'speaker';
    label.textContent = who === 'agent' ? 'Relay' : running ? 'Caller' : 'You';
    const body = document.createElement('p');
    // An agent can reflect a contact detail in its own transcript line.
    // Keep the approved center number readable when it is the only match.
    if (who === 'user') body.textContent = D.safeUser(text);
    else if (text === D.say.number) body.textContent = 'Army CSP Virtual Center · ' + D.references.cspPhone;
    else if (channel === 'Live' && D.pii(text.replaceAll(D.references.cspPhone, ''))) {
      body.textContent = '[Personal details omitted]';
    } else body.textContent = text;
    item.append(label, body);
    $('lines').append(item);
    $('lines').scrollTop = $('lines').scrollHeight;
  }

  function choices(state) {
    $('answers').replaceChildren();
    if (running || connecting || channel === 'Live') return;
    const options = state.state === 'start'
      ? ['I need SkillBridge help', 'I’m leaving the Army', 'We want to host an intern']
      : D.choices(state);
    for (const text of options) {
      const button = document.createElement('button');
      button.className = 'chip';
      button.textContent = text;
      button.onclick = () => {
        // Ignore stale taps after a correction or a change of destination.
        if (mic || $('caller').value.trim() || button.parentNode !== $('answers')) return;
        if (text === 'New call') reset();
        else interact(text);
        if (!button.isConnected && $('handoff').hidden) ($('answers').firstElementChild || $('caller')).focus({preventScroll:true});
      };
      $('answers').append(button);
    }
  }

  let activeDownload = null, copyAttempt = 0;

  function preview(prefix, text) {
    setText(prefix + 'Text', text);
    $(prefix + 'Text').hidden = !text;
    setText(prefix + 'Preview', text ? 'Hide text' : 'Show text');
    $(prefix + 'Preview').setAttribute('aria-expanded', String(Boolean(text)));
  }

  function clearDownloads() {
    activeDownload = null;
    copyAttempt++;
    setText('copied', '');
    for (const prefix of ['save', 'export']) {
      setText(prefix + 'Status', '');
      $(prefix + 'Recovery').hidden = true;
      preview(prefix, '');
    }
  }

  function displayRoute(s) {
    // Keep selectable text through unrelated updates such as toggling sound.
    if (activeDownload && !isCurrentDownload(activeDownload)) clearDownloads();
    const topic = D.topics[s.topic];
    const pending = s.state === 'end' ? 'No office selected' :
      s.state === 'start' ? 'Waiting for a question' : 'Clarifying the request';
    setText('route', topic?.office || pending);
    let tip = '';
    if (!topic && s.state === 'end') tip = 'Open Sources or select New call to start over.';
    else if (s.state === 'restate') tip = D.say.privacy;
    else if (!topic) tip = s.state === 'start'
      ? 'Choose a caller below or type a question to begin.'
      : 'No transfer until the right desk is identified.';
    else if (s.state === 'offer') tip = 'Waiting for permission to try a transfer.';
    else if (s.state === 'note') tip = 'A question can be prepared without sharing contact details.';
    else tip = s.nextStep || topic.step;
    setText('tip', tip);
    $('tip').hidden = !tip;
    $('trace').replaceChildren();
    for (const event of s.trace) {
      const li = document.createElement('li');
      const tick = document.createElement('span');
      const caution = /failed|No pickup|unavailable|declined|offline/i.test(event);
      tick.className = caution ? 'tick caution' : 'tick';
      tick.textContent = caution ? '–' : '✓';
      li.append(tick, document.createTextNode(event));
      $('trace').append(li);
    }
    $('result').hidden = !s.outcome;
    setText('result', s.outcome);
    $('result').className = /unavailable|stopped|attempted/.test(s.outcome) ? 'warn' : '';
    // Put the result next to the conversation, ahead of the simulator controls.
    // A pending draft offer has no copyable question yet.
    const done = Boolean(topic && s.state === 'end');
    $('handoff').hidden = $('saveSteps').hidden = !done;
    setText('handoffOffice', done ? topic.office : '');
    setText('handoffTitle', !done ? '' : s.note ? 'Your question' : 'Your next step');
    $('handoffStep').hidden = !done || Boolean(s.note);
    setText('handoffStep', done && !s.note ? tip : '');
    setText('onPage', done ? topic.hint : '');
    setText('guidance', done ? topic.source + ' ↗' : '');
    const question = done ? s.note : '';
    if ($('take').textContent !== question) {
      copyAttempt++;
      setText('copied', '');
      setText('take', question);
    }
    $('copy').hidden = $('take').hidden = !question;
    $('localDraft').hidden = !s.canDraftLocally;
    $('next').hidden = !topic || done;
    for (const id of ['next', 'guidance']) {
      if (topic && id === (done ? 'guidance' : 'next')) $(id).href = topic.url;
      else $(id).removeAttribute('href');
    }
  }

  // Only move focus after a local action. Live callbacks and status updates
  // must not interrupt typing or repeatedly pull the page back to the result.
  function revealResult() {
    if ($('handoff').hidden || channel !== 'Practice') return false;
    $('handoffTitle').focus({preventScroll:true});
    $('handoff').scrollIntoView({block:'nearest'});
    return true;
  }

  function show() {
    const s = desk.get();
    const inCall = !!session || connecting;
    const finished = channel === 'Practice' && s.state === 'end';
    const locked = running || connecting || ending || finished || (channel === 'Live' && !session);
    document.querySelectorAll('[data-condition]').forEach(el =>
      el.setAttribute('aria-pressed', String(el.dataset.condition === selected)));
    setText('condition', conditions[selected][1]);
    displayRoute(s);
    $('say').hidden = finished || (channel === 'Live' && !inCall);
    $('send').disabled = $('caller').disabled = locked;
    $('caller').placeholder = finished ? 'Select New call to start again' : 'Type a reply';
    $('mic').disabled = locked || inCall;
    $('play').disabled = inCall;
    $('skip').hidden = !running;
    $('compare').disabled = inCall;
    $('play').innerHTML = running ? icon('stop') + 'Stop sample' : icon('play') + 'Play sample call';
    $('play').classList.toggle('stop', running);
    const liveLabel = liveHost ? 'Start live voice' : 'ElevenLabs';
    $('live').innerHTML = icon(inCall ? 'stop' : 'head') +
      (ending ? 'Ending…' : connecting ? 'Cancel' : session ? 'End live call' : liveLabel);
    $('sound').innerHTML = icon(muted ? 'mute' : 'vol');
    $('sound').title = muted ? 'Turn on local speech' : 'Mute local speech';
    $('sound').setAttribute('aria-label', $('sound').title);
    $('sound').disabled = inCall;
    $('live').disabled = ending || running;
    $('reset').disabled = inCall;
    document.querySelectorAll('#cards button').forEach(b => { b.disabled = inCall || running; });
    setText('mode', (channel === 'Live' ? 'ElevenLabs' : 'Local demo') + ' · Simulated transfers');
    setText('stageNote', stageNote());
    practiceStatus();
    choices(s);
    updatePracticeInput();
  }

  function practiceStatus() {
    if (running || channel !== 'Practice' || mic) return;
    const { state } = desk.get();
    const ready = state === 'start' && !startTime;
    status(cancelSpeech ? 'Relay speaking' : state === 'end' ? 'Practice complete' :
      ready ? 'Ready to practice' : 'Local practice');
  }

  // Epochs invalidate pending callbacks from a previous call or sample.
  function reset() {
    if (session || connecting) return;
    epoch++;
    clearDownloads();
    running = ending = hiddenEnd = awaitingReply = false;
    sampleTurn = 0;
    stopTimer();
    startTime = null;
    channel = 'Practice';
    excludedChanges = false;
    cancelSpeech?.();
    speechFailed = false;
    endDictation();
    talking = false;
    desk = D.create(selected);
    setText('clock', '00:00');
    setText('help', help);
    $('caller').value = '';
    $('lines').replaceChildren();
    line('agent', D.say.open);
    show();
  }

  async function interact(text) {
    if (!text.trim() || running || connecting || ending) return;
    if (session) {
      desk.revokeConsent();
      if (D.pii(text)) {
        // Apply a stop or invalidate a mixed correction locally. Never
        // submit the rejected text to the SDK or put it in the transcript.
        desk.observe(text);
        show();
        return setText('help', desk.get().outcome === 'Declined'
          ? 'Stopped on this device. Your reply was not sent. Leave out personal details.'
          : 'Reply not sent. Leave out personal details and restate your request.');
      }
      const current = session;
      const submitted = ++editVersion;
      clearDownloads();
      setText('help', liveHelp);
      try {
        const result = await current.send(text);
        if (result !== 'superseded' || session !== current || ending || desk.get().state === 'end') return;
        desk.discardPendingOffer();
        show();
        if (submitted === editVersion) {
          setText('help', 'Replies overlapped. Confirm the office and your request again before continuing.');
        }
      } catch {
        if (session !== current || ending || submitted !== editVersion) return;
        if (!$('caller').value) $('caller').value = text;
        setText('help', 'Reply not confirmed. Check the text before trying again or end the call.');
      }
      return;
    }
    if (desk.get().state === 'end') {
      setText('help', 'This call is complete. Select New call to start again.');
      return;
    }
    endDictation();
    setText('help', help);
    cancelSpeech?.();
    const turn = ++epoch;
    startTimer();
    line('user', text);
    const answer = desk.reply(text);
    line('agent', answer);
    show();
    if (desk.get().state === 'end') {
      stopTimer();
      revealResult();
    }
    if (!muted && !speechFailed && localVoices().length) {
      status('Relay speaking');
      await speak(answer);
      if (turn === epoch) practiceStatus();
    }
  }

  async function sample() {
    if (running) return reset();
    if (session || connecting) return;
    reset();
    running = true;
    const turn = epoch;
    startTimer();
    show();
    status('Sample · Relay');
    await speak(D.say.open, true);
    for (const input of D.scenarios[0].turns) {
      if (turn !== epoch || desk.get().state === 'end') break;
      await wait(230);
      if (turn !== epoch) return;
      status('Sample · Caller');
      line('user', input);
      awaitingReply = true;
      await speak(input, true, true);
      if (turn !== epoch) return;
      const answer = desk.reply(input);
      awaitingReply = false;
      sampleTurn++;
      line('agent', answer);
      show();
      status('Sample · Relay');
      await speak(answer, true);
    }
    if (turn !== epoch) return;
    running = false;
    stopTimer();
    show();
    if (document.activeElement === $('play')) revealResult();
  }

  $('play').onclick = sample;
  // Finish only the remaining turns. A mid-call staffing change must not
  // rewrite a previous answer or repeat the caller's consent.
  function finishSample() {
    if (!running) return;
    epoch++;
    cancelSpeech?.();
    const inputs = D.scenarios[0].turns;
    while (sampleTurn < inputs.length && desk.get().state !== 'end') {
      const input = inputs[sampleTurn++];
      if (!awaitingReply) line('user', input);
      awaitingReply = false;
      line('agent', desk.reply(input));
    }
    running = false;
    stopTimer();
    show();
    if (!revealResult()) $('lines').focus({preventScroll:true});
  }
  $('skip').onclick = finishSample;
  $('reset').onclick = reset;
  $('sound').onclick = () => {
    muted = !muted;
    if (muted) cancelSpeech?.();
    else speechFailed = false;
    show();
  };
  $('say').onsubmit = e => {
    e.preventDefault();
    if ($('caller').disabled) return;
    const text = $('caller').value.trim();
    $('caller').value = '';
    if (text) interact(text);
  };

  for (const [key, [label]] of Object.entries(conditions)) {
    const button = document.createElement('button');
    button.dataset.condition = key;
    button.innerHTML = icon(key) + label;
    button.onclick = () => {
      selected = key;
      // Keep the condition in finished notes tied to the original result.
      if (desk.get().state !== 'end') desk.setMode(key);
      show();
      if (desk.get().state === 'end') setText('help', 'The new condition applies to your next call.');
    };
    $('conditions').append(button);
  }

  const scenarios = ['A soldier has a willing host', 'A service member starts transition',
    'An employer wants to host', 'An employer has already applied'];
  for (const [i, scenario] of D.scenarios.entries()) {
    const button = document.createElement('button');
    button.innerHTML = '<span><strong>' + scenario.label + '</strong><small>' + scenarios[i] +
      '</small></span>' + icon('right');
    button.onclick = () => {
      reset();
      interact(scenario.turns[0]);
      $('lines').scrollIntoView({ block: 'nearest' });
    };
    $('cards').append(button);
  }

  const dialog = $('modal');
  let voiceConfirmation = null;
  const pages = {
    guide: ['Test the handoff',
      '<p>This is an independent simulation. The people, availability and transfers are fictional. Use made-up questions only.</p>' +
      '<ol><li>Keep <strong>Steps away</strong> selected and play the sample. Relay should stop before transfer, then offer a draft question.</li>' +
      '<li>Select <strong>Available</strong>. Try the same call. The result should be a simulated pickup only after you say yes.</li>' +
      '<li>Choose <strong>After hours</strong>. Start a company inquiry, then decline the draft. No callback should be promised.</li>' +
      '<li>Try <strong>Status offline</strong>. Without confirmation, Relay should leave you with an official source.</li>' +
      '</ol><p>Choose <strong>Compare all four outcomes</strong> for instant transcripts. Choose <strong>Just the official link</strong> to see where to go without a transfer or draft. Choose <strong>Draft a question instead</strong> for wording to use yourself. Use <strong>Save next steps</strong> for the office, official link and any question you approved. <strong>Save test note</strong> adds the simulation log. Neither includes the transcript.</p>' +
      '<p>Type to interrupt Relay. If on-device dictation is available, select the microphone to dictate a reply. Review or edit it, then press Send. Clear the reply box to use suggestions.</p>' +
      '<p>Local practice uses fixed rules and an English voice on this device when available. The ElevenLabs button explains the private voice option.</p>'],
    sources: ['Official routing references',
      '<p>Sources checked ' + D.references.reviewed + '. All transfers are simulated. External pages need an internet connection.</p>' +
      '<ul><li><a rel="noopener noreferrer" target="_blank" href="'+D.topics.tap.url+'">Military OneSource · TAP</a><br>' + D.topics.tap.hint + '</li>' +
      '<li><a rel="noopener noreferrer" target="_blank" href="'+D.topics.army.url+'">U.S. Army · Career Skills Program</a><br>' + D.topics.army.hint + '<details><summary>Show the CSP Virtual Center number</summary><p>' + D.references.cspPhone + '</p></details></li>' +
      '<li><a rel="noopener noreferrer" target="_blank" href="'+D.topics.employer.url+'">SkillBridge · Contacts</a><br>' + D.topics.service.hint + ' ' + D.topics.employer.hint + ' For a pending application, choose Check on the Status of an Existing Application.</li>' +
      '</ul><h3>Checking a Defense Industrial Base opportunity?</h3>' +
      '<p>Open <a rel="noopener noreferrer" target="_blank" href="' + D.references.locations + '">SkillBridge Locations</a>. Filter Mission by DIB and check the specific opportunity for the DIB mission icon. The company name alone cannot confirm designation.</p>' +
      '<p><a rel="noopener noreferrer" target="_blank" href="' + D.references.dibNotice + '">Read the official DIB notice (PDF)</a>.</p>' +
      '<p>Confirm your next step with a counselor. Relay cannot determine eligibility or access case files.</p>'],
    local: ['Try ElevenLabs voice',
      '<p>The sample uses on-device English speech when available. Otherwise, it plays as a timed transcript. No ElevenLabs account or credits are needed for practice.</p>' +
      '<h3>Private live version</h3><p>Follow the README to set up a private agent and open the local server. This button will then start a voice conversation with ElevenLabs.</p>' +
      '<p>The same desk conditions and simulated handoff run in both versions. Never paste API keys into the chat or this page.</p>'],
    voice: ['Start a private ElevenLabs call?',
      '<p>Live mode sends microphone audio, typed turns and simulated tool results to ElevenLabs. It can use account credits. Use fictional details only.</p>' +
      '<p>Typing cancels earlier permission. The microphone stays live while you edit. Send or clear your reply before confirming a transfer or draft.</p>' +
      '<p>Choose the staffing condition before you begin. This mode requires microphone access even if you type. For text only, use local practice. Switching tabs or apps ends voice. Calls last at most three minutes. No one is actually called.</p>' +
      '<button class="dialog-btn" id="confirmLive">Start ElevenLabs session</button>'],
    dictation: ['Voice input',
      '<p>This browser doesn’t offer ready-to-use local English speech recognition here. To dictate on Windows, focus the reply box and press <strong>Windows + H</strong>. Your operating system may use its online speech service. Use fictional details only.</p>' +
      '<p>You can also type or select a reply. The private ElevenLabs mode supports a two-way voice call.</p>' +
      '<button id="toInput" class="dialog-btn">Focus reply box</button>']
  };

  function modal(which) {
    endDictation();
    dialog.classList.remove('compareView');
    setText('dialogTitle', pages[which][0]);
    $('dialogText').innerHTML = pages[which][1];
    dialog.showModal();
    voiceConfirmation = null;
    if (which === 'voice') {
      const confirm = () => {
        if (document.hidden || !dialog.open || voiceConfirmation !== confirm) return;
        voiceConfirmation = null;
        dialog.close();
        liveStart();
      };
      voiceConfirmation = confirm;
      $('confirmLive').onclick = confirm;
    }
    if (which === 'dictation') $('toInput').onclick = () => { dialog.close(); $('caller').focus(); };
  }
  $('close').onclick = () => {
    voiceConfirmation = null;
    dialog.close();
  };
  document.querySelectorAll('[data-show]').forEach(b => { b.onclick = () => modal(b.dataset.show); });

  $('compare').onclick = () => {
    voiceConfirmation = null;
    endDictation();
    if (session || connecting) return;
    const openedAt = epoch;
    const explanation = {
      drop: 'The counselor steps away after the offer. Relay stops the transfer and asks before drafting a question.',
      open: 'The caller agrees and the counselor confirms pickup on a second check.',
      away: 'The desk is closed. Relay offers to draft a question without attempting a transfer.',
      offline: 'Relay cannot verify staffing. The caller gets an official contact path.'
    };
    const grid = document.createElement('div');
    grid.className = 'compareGrid';
    for (const { mode, outcome } of review.compare(D)) {
      const card = document.createElement('button');
      card.className = 'compareCard';
      card.innerHTML = '<span class="mini">' + icon(mode) + conditions[mode][0] + '</span>' +
        '<strong></strong><small></small><span class="textlink">View sample ' + icon('right') + '</span>';
      card.querySelector('strong').textContent = outcome;
      card.querySelector('small').textContent = explanation[mode];
      card.onclick = () => {
        if (!dialog.open || document.hidden || openedAt !== epoch ||
            grid.parentNode !== $('dialogText') || session || connecting) return;
        dialog.close();
        selected = mode;
        reset();
        running = true;
        finishSample();
        if ($('handoff').hidden) $('lines').scrollIntoView({block:'nearest'});
      };
      grid.append(card);
    }
    dialog.classList.add('compareView');
    setText('dialogTitle', 'One request, four outcomes');
    const intro = document.createElement('p');
    intro.textContent = 'An Army caller has an unlisted host and needs to start off cycle. Choose an outcome to replace the current call with its sample transcript.';
    $('dialogText').replaceChildren(intro, grid);
    dialog.showModal();
  };

  $('localDraft').onclick = () => {
    if (session || connecting || ending || !desk.draftLocally()) return;
    show();
    setText('copied', 'Prepared on this device. Review the wording before you copy it.');
    setText('help', 'Select New call to practice locally. Close this tab if the microphone indicator stays on.');
    $('handoffTitle').focus({preventScroll:true});
    $('handoff').scrollIntoView({block:'nearest'});
  };

  // Only the newest explicit copy action may change feedback or selection.
  async function copyText(text, target, statusId, label, valid, reveal) {
    const attempt = ++copyAttempt;
    const current = () => attempt === copyAttempt && valid();
    setText('copied', '');
    if (activeDownload) setText(activeDownload.prefix + 'Status', activeDownload.hint);
    try {
      await navigator.clipboard.writeText(text);
      if (current()) setText(statusId, label + ' copied.');
    } catch {
      if (!current()) return;
      reveal?.();
      let highlighted = false;
      try {
        const range = document.createRange();
        range.selectNodeContents(target);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        const normalize = value => value.replaceAll('\r\n', '\n');
        highlighted = normalize(selection.toString()) === normalize(text);
      } catch {
        // Manual selection is still possible in restricted browsers.
      }
      const item = reveal ? 'text' : 'question';
      const location = reveal ? 'below' : 'above';
      setText(statusId, highlighted
        ? 'Choose Copy on your device to copy the highlighted ' + item + '.'
        : 'Automatic copy is unavailable. Select the ' + item + ' ' + location + ' and choose Copy.');
    }
  }

  $('copy').onclick = () => {
    const source = desk, note = desk.get().note;
    if (!note || $('copy').hidden) return;
    return copyText(note, $('take'), 'copied', 'Question',
      () => desk === source && !$('copy').hidden && desk.get().note === note);
  };

  // A pending availability check belongs to the same attempt as the recognizer.
  // Retire the attempt before calling abort, which can synchronously fire events.
  function endDictation(message = help) {
    if (!mic) return;
    const { recognition, timer } = mic;
    mic = null;
    clearTimeout(timer);
    if (recognition) {
      recognition.onresult = recognition.onerror = recognition.onend = null;
      try { recognition.abort(); } catch {
        message = 'Close this tab if the microphone indicator stays on.';
      }
    }
    updatePracticeInput();
    practiceStatus();
    setText('help', message);
  }

  function updatePracticeInput() {
    const label = mic ? 'Cancel dictation' : 'Use on-device dictation';
    $('mic').title = label;
    $('mic').setAttribute('aria-label', label);
    $('mic').setAttribute('aria-pressed', String(Boolean(mic)));
    $('mic').classList.toggle('active', Boolean(mic));
    $('mic').innerHTML = icon(mic ? 'stop' : 'mic');
    updateSuggestions();
  }

  function updateSuggestions() {
    const reviewing = Boolean(mic || $('caller').value.trim());
    for (const button of $('answers').children) button.disabled = reviewing;
  }

  const editHelp = 'Send your reply or clear it to use a suggested answer.';
  $('caller').oninput = () => {
    clearDownloads();
    if (session && !ending) {
      // Keep the edit on this device. Even clearing it cannot restore a yes.
      editVersion++;
      desk.revokeConsent();
      setText('help', hasEdit() ? pendingHelp : 'Reply cleared. Confirm again to allow a transfer or draft.');
      return;
    }
    if (channel !== 'Practice' || running) return;
    cancelSpeech?.();
    const hint = $('caller').value.trim() ? editHelp : help;
    if (mic) return endDictation(hint);
    updateSuggestions();
    practiceStatus();
    setText('help', hint);
  };

  $('mic').onclick = async () => {
    if (mic) return endDictation('Dictation canceled. Type a reply or try again.');
    if ($('mic').disabled || document.hidden || dialog.open) return;
    cancelSpeech?.();
    practiceStatus();
    if ($('caller').value.trim()) {
      setText('help', 'Send or clear your reply before dictating.');
      $('caller').focus();
      return;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR || !('processLocally' in SR.prototype) || typeof SR.available !== 'function') {
      return modal('dictation');
    }
    const attempt = {};
    mic = attempt;
    updatePracticeInput();
    status('Checking dictation');
    setText('help', 'Checking for on-device dictation. Tap stop to cancel.');
    function timeout(ms) {
      clearTimeout(attempt.timer);
      attempt.timer = setTimeout(() => {
        if (mic === attempt) endDictation('Dictation timed out. Type a reply or try again.');
      }, ms);
    }
    timeout(8000);
    try {
      const availability = await SR.available({ langs: ['en-US'], processLocally: true });
      if (mic !== attempt) return;
      if (document.hidden || dialog.open || $('caller').value.trim()) return endDictation();
      if (availability !== 'available') return modal('dictation');
      const r = new SR();
      r.lang = 'en-US';
      r.processLocally = true;
      if (r.processLocally !== true) return modal('dictation');
      r.continuous = r.interimResults = false;
      r.onresult = e => {
        if (mic !== attempt) return;
        if (document.hidden || $('caller').value.trim()) return endDictation();
        const results = Array.from(e.results || []);
        if (!results.length || results.some(result => !result.isFinal)) return;
        // Never reduce a partial correction to a leading “yes”.
        const parts = results.map(result => result[0]?.transcript);
        if (parts.some(part => typeof part !== 'string' || !part.trim())) {
          return endDictation('Incomplete reply. Type it or try again.');
        }
        const text = parts.map(part => part.trim()).join(' ');
        if (text.length > $('caller').maxLength) {
          return endDictation('Try a shorter reply or type it instead.');
        }
        $('caller').value = text;
        endDictation('Check the wording. Edit or send your reply, or clear it to use a suggestion.');
      };
      r.onerror = () => {
        if (mic === attempt) endDictation('Could not dictate. Type your reply or try again.');
      };
      r.onend = () => {
        if (mic !== attempt) return;
        attempt.recognition = null;
        endDictation('No reply captured. Type a reply or try again.');
      };
      attempt.recognition = r;
      timeout(20000);
      status('Local dictation');
      setText('help', 'Dictating on this device. Tap stop to cancel. Review your reply before sending.');
      r.start();
    } catch {
      if (mic === attempt) modal('dictation');
    }
  };

  async function liveStart() {
    if (document.hidden || !liveHost || session || connecting || running) return;
    reset();
    connecting = true;
    channel = 'Live';
    liveController = new AbortController();
    const { signal } = liveController;
    const turn = epoch;
    $('lines').replaceChildren();
    show();
    status('Connecting');
    setText('help', liveHelp);

    function finish(reason, details = {}) {
      if (turn !== epoch || signal.aborted) return;
      // Retire all callbacks now, even before a new conversation starts.
      epoch++;
      const pending = hasEdit();
      excludedChanges = pending || Boolean(details.unconfirmed);
      desk.endSession({ unconfirmed: excludedChanges });
      $('caller').value = '';
      session = null;
      liveController = null;
      connecting = talking = ending = false;
      stopTimer();
      show();
      status(reason === 'error' ? 'Connection lost' : 'Live call ended');
      const state = desk.get();
      let recovery = 'Select New call to return to local practice.';
      if (pending || details.unconfirmed) {
        // A failed send can leave the text in the same field as a local edit.
        // Delivery is unknown in that case, even though the input is visible.
        const notice = details.unconfirmed ? 'Your last reply was not confirmed.' : 'Your edit was not sent.';
        recovery = notice + (state.note ? ' The question shown uses the previous details.' :
          ' Select New call to start over or open Sources.');
      } else if (state.canDraftLocally) {
        recovery = 'You can draft a question on this device using the last confirmed details. No reconnection is needed.';
      } else if (state.note) {
        recovery = 'Your question is still available to copy.';
      }
      const warning = reason === 'error'
        ? 'Connection lost. Close this tab if the microphone indicator stays on. '
        : hiddenEnd ? 'Voice ended because this tab was hidden. ' : 'Live call ended. ';
      setText('help', warning + recovery);
    }

    try {
      const { startLive } = await import('/live.js');
      if (turn !== epoch || signal.aborted) return;
      const call = await startLive({
        signal,
        revokeConsent: desk.revokeConsent,
        getEditVersion: () => editVersion,
        echoKey: D.echoKey,
        onRepeat: () => {
          if (turn !== epoch || signal.aborted) return;
          setText('help', hasEdit() ? pendingHelp : 'That matched a recent typed reply. Type it again or say it differently to confirm.');
        },
        onLine: (who, text) => {
          if (turn !== epoch || signal.aborted) return;
          if (who === 'user') {
            desk.observe(text);
            const state = desk.get();
            const privacy = state.outcome === 'Declined' ? D.say.privateStop : D.say.privacy;
            setText('help', D.pii(text) || state.state === 'restate' ?
              privacy : hasEdit() ? pendingHelp : liveHelp);
            // Apply spoken stops and corrections, but never bank spoken
            // permission while the caller is composing another reply.
            if (hasEdit()) desk.revokeConsent();
            show();
          }
          line(who, text);
        },
        onStatus: value => {
          if (turn !== epoch) return;
          talking = value === 'Speaking';
          if (value === 'Ending') {
            ending = true;
            show();
          }
          status(value);
        },
        onEnd: finish,
        routeDesk: params => {
          if (turn !== epoch) return { status: 'blocked' };
          if (hasEdit() && params.action !== 'decline') {
            return { status: 'blocked', simulated: true, connected: false,
              reply: 'No action taken. Wait for the caller to confirm the request before continuing.' };
          }
          const result = desk.tool(params);
          show();
          return result;
        }
      });
      if (turn !== epoch || signal.aborted || !connecting) return call.end();
      session = call;
      connecting = false;
      startTimer();
      show();
    } catch (error) {
      if (turn !== epoch || signal.aborted) return;
      connecting = false;
      liveController = null;
      session = null;
      reset();
      let guidance = 'Could not start live voice. Check microphone access, your server and agent setup.';
      if (error?.code === 'SIGNING_BUSY') guidance = 'Another private session is starting. Wait for it to finish before trying again.';
      if (error?.code === 'SIGNING_FAILED') guidance = 'Voice session unavailable. Check your connection, private agent and routing tool settings.';
      if (error?.code === 'SIGNING_TIMEOUT') guidance = 'Private session setup timed out. Check your connection and try again.';
      setText('help', guidance + ' Local practice is available.');
    }
  }

  function cancelStartup() {
    const controller = liveController;
    liveController = null;
    connecting = false;
    reset();
    controller?.abort();
    setText('help', 'Connection canceled. Dismiss any remaining microphone prompt.');
  }

  $('live').onclick = async () => {
    if (connecting) return cancelStartup();
    if (session) return session.end().catch(() => {});
    if (!document.hidden) modal(liveHost ? 'voice' : 'local');
  };

  // Mobile browsers can suspend a tab without ever sending pagehide. End
  // voice now, while keeping confirmed steps available on an ordinary switch.
  window.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    if (voiceConfirmation) {
      voiceConfirmation = null;
      if (dialog.open) dialog.close();
    }
    endDictation();
    cancelSpeech?.();
    if (running && !muted && localVoices().length) {
      // Keep the transcript running. Do not resume audio in a new setting.
      muted = true;
      show();
    }
    if (connecting) return cancelStartup();
    if (session && !ending) {
      hiddenEnd = true;
      setText('help', 'This tab was hidden. Ending voice. Close this tab if the microphone indicator stays on.');
      session.end().catch(() => {});
    }
  });

  // Navigation is different from switching tabs. Retire the old desk and
  // erase its transcript and unsent edits before a history snapshot is kept.
  function leavePage() {
    const controller = liveController;
    const active = session;
    const closing = ending;
    voiceConfirmation = null;
    liveController = session = null;
    connecting = false;
    // Block the session before closing UI. The SDK may still be shutting down
    // when a restored page starts another practice call.
    epoch++;
    if (!active) controller?.abort();
    else if (!closing) active.end().catch(() => {});
    if (dialog.open) dialog.close();
    reset();
  }
  window.addEventListener('pagehide', leavePage);
  window.addEventListener('pageshow', event => {
    if (event.persisted) leavePage();
  });

  function changesExcluded() {
    return hasEdit() || excludedChanges || Boolean(session?.hasUnconfirmedReply());
  }

  function reportFor(prefix) {
    const s = desk.get();
    return prefix === 'save' ? review.nextSteps(s, changesExcluded()) :
      review.practiceNote(s, channel, conditions[s.mode][0], changesExcluded());
  }

  function isCurrentDownload(record) {
    return activeDownload === record && record.source === desk && record.report === reportFor(record.prefix);
  }

  function download(prefix, filename) {
    const report = reportFor(prefix);
    if (!report) return;
    clearDownloads();
    // A click can silently fail in an embedded browser. Keep a user-initiated
    // fallback for the same filtered report without reading the transcript.
    const record = { prefix, report, source: desk };
    activeDownload = record;
    let url;
    try {
      const link = document.createElement('a');
      if (!('download' in link)) throw Error('Download unavailable');
      url = URL.createObjectURL(new Blob([report], { type: 'text/plain;charset=utf-8' }));
      link.href = url;
      link.download = filename + '-' + Date.now() + '.txt';
      link.click();
      record.hint = 'Download requested. If the file doesn’t appear, you can copy it here.';
    } catch {
      record.hint = 'Download unavailable. Use Copy or select the text manually.';
      if (isCurrentDownload(record)) preview(prefix, report);
    } finally {
      if (url) setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    if (!isCurrentDownload(record)) return;
    if (changesExcluded()) record.hint += ' Unsent or unconfirmed changes are excluded.';
    setText(prefix + 'Status', record.hint);
    $(prefix + 'Recovery').hidden = false;
    $(prefix + 'Recovery').scrollIntoView({block:'nearest'});
  }

  for (const prefix of ['save', 'export']) {
    const text = $(prefix + 'Text');
    $(prefix + 'Preview').onclick = () => {
      const record = activeDownload;
      if (record?.prefix !== prefix || !isCurrentDownload(record)) return;
      copyAttempt++;
      setText(prefix + 'Status', record.hint);
      preview(prefix, text.hidden ? record.report : '');
    };
    $(prefix + 'Copy').onclick = () => {
      const record = activeDownload;
      if (record?.prefix !== prefix || !isCurrentDownload(record)) return;
      return copyText(record.report, text, prefix + 'Status', prefix === 'save' ? 'Next steps' : 'Test note',
        () => isCurrentDownload(record), () => preview(prefix, record.report));
    };
  }

  $('saveSteps').onclick = () => {
    if (!$('saveSteps').hidden) download('save', 'Relay-next-steps');
  };
  $('export').onclick = () => download('export', 'Relay-test');

  // A decorative activity indicator. No access to microphone samples.
  const canvas = $('wave'), ctx = canvas.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let previous = -100, speed = 0;
  function wave(ms) {
    requestAnimationFrame(wave);
    const active = playing || talking;
    if (document.hidden || ms - previous < (reduced.matches ? 1000 : active ? 31 : 62)) return;
    previous = ms;
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const t = reduced.matches ? .5 : ms * .00075;
    speed += ((active ? 1 : 0) - speed) * .2;
    for (let j = 0; j < 40; j++) {
      const r = j / 39, phi = r * 2.6 + Math.sin(t) * .4;
      ctx.lineWidth = 1.1;
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, 'rgba(75,160,162,.08)');
      g.addColorStop(.32, 'rgba(74,212,209,' + (.2 + r * .36) + ')');
      g.addColorStop(.54, 'rgba(179,252,199,' + (.26 + .4 * r) + ')');
      g.addColorStop(.78, 'rgba(228,194,122,' + (.25 - .12 * r) + ')');
      g.addColorStop(1, 'rgba(135,231,183,.02)');
      ctx.strokeStyle = g;
      ctx.beginPath();
      for (let i = 0; i <= 220; i++) {
        const x = i / 220, p = x - .5, bell = Math.exp(-19 * p * p);
        const a = (.19 + .81 * bell) * (.78 + .14 * speed * Math.sin(9 * t));
        const y = .5 + a * (
          .325 * Math.sin(x * 16 + phi + t * .58 + speed * .26 * Math.sin(6 * t)) +
          .158 * Math.cos(x * 28 - phi * .81 - t * .27) + .115 * Math.sin(x * 8 + phi * 2 + t) +
          speed * .068 * Math.cos(x * 43 + t * 7)
        );
        ctx.lineTo(x * w, h * y);
      }
      ctx.stroke();
    }
  }

  reset();
  requestAnimationFrame(wave);
})();
