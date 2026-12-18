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
  const setText = (id, text) => { $(id).textContent = text; };
  const status = text => setText('state', text);

  let selected = 'drop', desk = D.create(selected);
  let epoch = 0, running = false, muted = false, playing = false;
  let timer = null, startTime = null, mic = null;
  let session = null, connecting = false, talking = false, channel = 'Practice';
  let liveController = null, ending = false, sampleTurn = 0, awaitingReply = false;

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
    if (muted || !voice || speechFailed) return pause();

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
        utterance.onstart = () => { playing = true; };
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
    body.textContent = who === 'user' ? D.safeUser(text) : text;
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
        if (text === 'New call') reset();
        else interact(text);
        if (!button.isConnected) ($('answers').firstElementChild || $('caller')).focus({preventScroll:true});
      };
      $('answers').append(button);
    }
  }

  function displayRoute(s) {
    const topic = D.topics[s.topic];
    const pending = s.state === 'start' ? 'Waiting for a question' : 'Clarifying the request';
    setText('route', topic?.office || pending);
    let tip = '';
    if (!topic) tip = s.state === 'start'
      ? 'Choose a caller below or type a question to begin.'
      : 'No transfer until the right desk is identified.';
    else if (s.state === 'offer') tip = 'Waiting for permission to try a transfer.';
    else if (s.state === 'note') tip = 'A question can be prepared without sharing contact details.';
    else tip = topic.step;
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
    if ($('take').textContent !== s.note) setText('copied', '');
    $('copy').hidden = $('take').hidden = !s.note;
    setText('take', s.note);
    $('next').hidden = !topic;
    if (topic) $('next').href = topic.url;
    else $('next').removeAttribute('href');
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
    $('send').disabled = $('caller').disabled = locked;
    $('caller').placeholder = finished ? 'Select New call to start again' : 'Type your reply or use dictation';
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
    if (!running && channel === 'Practice' && !mic) {
      const ready = s.state === 'start' && !startTime;
      status(s.state === 'end' ? 'Practice complete' : ready ? 'Ready to practice' : 'Local practice');
    }
    choices(s);
  }

  // Epochs invalidate pending callbacks from a previous call or sample.
  function reset() {
    if (session || connecting) return;
    epoch++;
    running = ending = awaitingReply = false;
    sampleTurn = 0;
    stopTimer();
    startTime = null;
    channel = 'Practice';
    cancelSpeech?.();
    speechFailed = false;
    mic?.abort();
    mic = null;
    $('mic').classList.remove('active');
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
      if (D.pii(text)) return setText('help', 'Remove personal details before sending.');
      try { await session.send(text); }
      catch { setText('help', 'Could not send. End the call and check your connection.'); }
      return;
    }
    if (desk.get().state === 'end') {
      setText('help', 'This call is complete. Select New call to start again.');
      return;
    }
    if (mic) {
      mic.abort();
      mic = null;
      $('mic').classList.remove('active');
    }
    cancelSpeech?.();
    const turn = ++epoch;
    startTimer();
    line('user', text);
    const answer = desk.reply(text);
    line('agent', answer);
    show();
    if (desk.get().state === 'end') stopTimer();
    if (!muted && !speechFailed && localVoices().length) {
      status('Relay speaking');
      await speak(answer);
      if (turn === epoch) show();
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
    $('lines').focus({preventScroll:true});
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
  const pages = {
    guide: ['Test the handoff',
      '<p>This is an independent simulation. The people, availability and transfers are fictional. Use made-up questions only.</p>' +
      '<ol><li>Keep <strong>Steps away</strong> selected and play the sample. Relay should stop before transfer, then offer a draft question.</li>' +
      '<li>Select <strong>Available</strong>. Try the same call. The result should be a simulated pickup only after you say yes.</li>' +
      '<li>Choose <strong>After hours</strong>. Start a company inquiry, then decline the draft. No callback should be promised.</li>' +
      '<li>Try <strong>Status offline</strong>. Without confirmation, Relay should leave you with an official source.</li>' +
      '</ol><p>Choose <strong>Compare all four outcomes</strong> for instant transcripts. To skip a transfer, choose <strong>Draft a question instead</strong>. You can copy the question or save a note without the transcript.</p>' +
      '<p>Local practice uses fixed rules and an English voice on this device when available. The ElevenLabs button explains the private voice option.</p>'],
    sources: ['Official routing references',
      '<p>These are public information sources. Only the destinations are real. Availability, handoffs and results are simulated.</p>' +
      '<ul><li><a rel="noopener noreferrer" target="_blank" href="'+D.topics.tap.url+'">Military OneSource · TAP</a><br>Starting a transition plan and finding an office.</li>' +
      '<li><a rel="noopener noreferrer" target="_blank" href="'+D.topics.army.url+'">U.S. Army · Career Skills Program</a><br>Individual internship inquiries and the Virtual Center.</li>' +
      '<li><a rel="noopener noreferrer" target="_blank" href="'+D.topics.employer.url+'">SkillBridge · Contacts</a><br>Member, new host and existing employer inquiries.</li>' +
      '</ul><h3>Checking a Defense Industrial Base opportunity?</h3>' +
      '<p>Open <a rel="noopener noreferrer" target="_blank" href="https://www.skillbridge.mil/locations">SkillBridge Locations</a>. Filter Mission by DIB and check the specific opportunity for a DIB shield. The company name alone cannot confirm designation.</p>' +
      '<p><a rel="noopener noreferrer" target="_blank" href="https://www.skillbridge.mil/static/docs/SkillBridge_Website_Mil_Members_DIB_Notice_20260603.pdf">Read the official DIB notice (PDF)</a>.</p>' +
      '<p>Confirm your next step with a counselor. Relay cannot determine eligibility or access case files.</p>'],
    local: ['Try ElevenLabs voice',
      '<p>The sample uses on-device English speech when available. Otherwise, it plays as a timed transcript. No ElevenLabs account or credits are needed for practice.</p>' +
      '<h3>Private live version</h3><p>Follow the README to set up a private agent and open the local server. This button will then start a voice conversation with ElevenLabs.</p>' +
      '<p>The same desk conditions and simulated handoff run in both versions. Never paste API keys into the chat or this page.</p>'],
    voice: ['Start a private ElevenLabs call?',
      '<p>Live mode sends microphone audio, typed turns and simulated tool results to ElevenLabs. It can use account credits. Use fictional details only.</p>' +
      '<p>Choose the staffing condition before you begin. Grant microphone permission only if you want to talk. The agent has a three-minute limit. No one is actually called.</p>' +
      '<button class="dialog-btn" id="confirmLive">Start ElevenLabs session</button>'],
    dictation: ['Voice input',
      '<p>This browser doesn’t offer ready-to-use local English speech recognition here. To dictate on Windows, focus the reply box and press <strong>Windows + H</strong>. Your operating system may use its online speech service. Use fictional details only.</p>' +
      '<p>You can also type or select a reply. The private ElevenLabs mode supports a two-way voice call.</p>' +
      '<button id="toInput" class="dialog-btn">Focus reply box</button>']
  };

  function modal(which) {
    dialog.classList.remove('compareView');
    setText('dialogTitle', pages[which][0]);
    $('dialogText').innerHTML = pages[which][1];
    dialog.showModal();
    if (which === 'voice') $('confirmLive').onclick = () => { dialog.close(); liveStart(); };
    if (which === 'dictation') $('toInput').onclick = () => { dialog.close(); $('caller').focus(); };
  }
  $('close').onclick = () => dialog.close();
  document.querySelectorAll('[data-show]').forEach(b => { b.onclick = () => modal(b.dataset.show); });

  $('compare').onclick = () => {
    if (session || connecting) return;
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
        dialog.close();
        selected = mode;
        reset();
        running = true;
        finishSample();
        $('lines').scrollIntoView({block:'nearest'});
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

  $('copy').onclick = async () => {
    const note = desk.get().note;
    if (!note) return;
    try {
      await navigator.clipboard.writeText(note);
      if (desk.get().note === note) setText('copied', 'Question copied.');
    } catch {
      if (desk.get().note !== note) return;
      const range = document.createRange();
      range.selectNodeContents($('take'));
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      setText('copied', 'Use your device’s Copy command to copy the highlighted question.');
    }
  };

  $('mic').onclick = async () => {
    if (mic) return mic.stop();
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR || !('processLocally' in SR.prototype) || typeof SR.available !== 'function') {
      return modal('dictation');
    }
    const turn = epoch;
    try {
      const availability = await SR.available({ langs: ['en-US'], processLocally: true });
      if (turn !== epoch || running || session || connecting || mic) return;
      if (availability !== 'available') return modal('dictation');
      cancelSpeech?.();
      const r = new SR();
      mic = r;
      r.lang = 'en-US';
      r.processLocally = true;
      r.continuous = false;
      r.onresult = e => {
        if (mic !== r) return;
        $('caller').value = e.results[0][0].transcript;
        setText('help', 'Check the wording, then send.');
      };
      r.onerror = () => {
        if (mic === r) setText('help', 'Could not dictate. Type your reply or use a suggested answer.');
      };
      r.onend = () => {
        if (mic !== r) return;
        mic = null;
        $('mic').classList.remove('active');
        show();
      };
      r.start();
      $('mic').classList.add('active');
      status('Local dictation');
    } catch {
      if (turn !== epoch) return;
      mic = null;
      modal('dictation');
    }
  };

  async function liveStart() {
    if (!liveHost || session || connecting || running) return;
    reset();
    connecting = true;
    channel = 'Live';
    liveController = new AbortController();
    const { signal } = liveController;
    const turn = epoch;
    $('lines').replaceChildren();
    show();
    status('Connecting');
    setText('help', 'ElevenLabs uses the microphone. Use fictional details only.');

    function finish(reason) {
      if (turn !== epoch || signal.aborted) return;
      session = null;
      liveController = null;
      connecting = talking = ending = false;
      stopTimer();
      show();
      status(reason === 'error' ? 'Connection lost' : 'Live call ended');
      setText('help', reason === 'error'
        ? 'The session stopped unexpectedly. Close this tab if the microphone indicator stays on.'
        : 'Live call ended. New call returns to local practice.');
    }

    try {
      const { startLive } = await import('/live.js');
      if (turn !== epoch || signal.aborted) return;
      const call = await startLive({
        signal,
        onLine: (who, text) => {
          if (turn !== epoch || signal.aborted) return;
          if (who === 'user') {
            desk.observe(text);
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
    } catch {
      if (turn !== epoch || signal.aborted) return;
      connecting = false;
      liveController = null;
      session = null;
      reset();
      setText('help', 'Could not start live voice. Check microphone access, your server and agent setup. Local practice is available.');
    }
  }

  $('live').onclick = async () => {
    if (connecting) {
      const controller = liveController;
      liveController = null;
      connecting = false;
      reset();
      controller?.abort();
      setText('help', 'Connection canceled. Dismiss any remaining microphone prompt.');
      return;
    }
    if (session) return session.end().catch(() => {});
    modal(liveHost ? 'voice' : 'local');
  };

  window.addEventListener('pagehide', () => {
    epoch++;
    liveController?.abort();
    liveController = null;
    session?.end().catch(() => {});
    mic?.abort();
    cancelSpeech?.();
    stopTimer();
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    session = null;
    connecting = false;
    reset();
  });

  $('export').onclick = () => {
    const s = desk.get();
    const report = review.practiceNote(s, channel, conditions[s.mode][0]);
    const url = URL.createObjectURL(new Blob([report], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Relay-test-' + Date.now() + '.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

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
