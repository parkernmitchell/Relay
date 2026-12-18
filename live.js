// Accept only the two fields in the client-tool schema. Never forward a
// free-text utterance or an unexpected field into the desk or its log.
export function deskTool(routeDesk, isClosed, revokeConsent) {
  const unavailable = JSON.stringify({
    status: 'unavailable', connected: false, message: 'Cannot verify desk availability. Do not claim a transfer.'
  });
  return async params => {
    if (isClosed()) return unavailable;
    // A rejected attempt must spend the pending answer just like desk.tool().
    // Never pass rejected input to the desk, even to clear its consent flag.
    try {
      if (!params || typeof params !== 'object' || Array.isArray(params) ||
          Object.keys(params).length !== 2 || !Object.hasOwn(params, 'topic') ||
          !Object.hasOwn(params, 'action')) return unavailable;
      const { topic, action } = params;
      if (!['tap', 'army', 'service', 'employer', 'status'].includes(topic) ||
          !['check', 'transfer', 'note', 'decline'].includes(action)) return unavailable;
      const result = routeDesk({ topic, action });
      if (typeof result?.status === 'string') return JSON.stringify(result);
    } catch {
      // Keep validation and routing errors private.
    } finally {
      revokeConsent?.();
    }
    return unavailable;
  };
}

// One client per page. Inject the SDK and signing request in offline tests.
export function createLiveClient({
  canUseMic = () => window.isSecureContext && navigator.mediaDevices?.getUserMedia,
  loadSDK = () => import('@elevenlabs/client'),
  request = (...args) => fetch(...args),
  timeoutMs = 45000, shutdownMs = 5000, sendTimeoutMs = 15000, now = () => performance.now()
} = {}) {
  let busy = false;
  return async function start({
    onLine, onStatus, onEnd, routeDesk, revokeConsent, echoKey, onRepeat,
    getEditVersion = () => 0, signal: cancelSignal
  }) {
    cancelSignal?.throwIfAborted();
    if (busy) throw Error('A live call is already starting or active.');
    if (!canUseMic()) throw Error('Use a microphone-enabled browser on the local Relay server.');
    busy = true;

    const controller = new AbortController();
    const { signal } = controller;
    const cancel = () => close();
    const deadline = setTimeout(cancel, timeoutMs);
    cancelSignal?.addEventListener('abort', cancel, { once: true });
    let call, ready = false, closing = Promise.resolve();
    let sending = '', lastTyped = '', turn = 0, unconfirmed = false;
    let lastTypedVersion = 0;

    // Text reflections have no reliable turn identifier. Keep only the last
    // eight relevant keys in this call; a new typed answer always bypasses them.
    const recent = new Map();
    function remember(text) {
      const key = echoKey?.(text);
      if (!key) return;
      recent.delete(key);
      recent.set(key, now() + 30000);
      if (recent.size > 8) recent.delete(recent.keys().next().value);
    }

    async function hangUp(session) {
      // An SDK disconnect can race with local cleanup. Never reopen or retry.
      let timer;
      try {
        return await Promise.race([
          Promise.resolve(session.endSession()).then(() => true),
          new Promise(resolve => { timer = setTimeout(() => resolve(false), shutdownMs); })
        ]);
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
      }
    }

    // A detached display must not keep the SDK open or strand the busy flag.
    function closingStatus(value) {
      try { onStatus(value); } catch { /* cleanup still runs */ }
    }

    function finish(reason) {
      busy = false;
      if (ready) {
        closingStatus(reason === 'error' ? 'Live session error' : 'Ended');
        onEnd(reason, { unconfirmed });
      }
    }

    function close(reason = 'ended', remote = false) {
      if (signal.aborted) return closing;
      // Block tools, sends and callbacks before awaiting any SDK work.
      controller.abort();
      // A broken observer must never prevent transport cleanup.
      try { revokeConsent?.(); } catch { /* tools are already blocked */ }
      recent.clear();
      sending = lastTyped = '';
      clearTimeout(deadline);
      cancelSignal?.removeEventListener('abort', cancel);
      if (!call || remote) {
        finish(reason);
      } else {
        if (ready) closingStatus('Ending');
        closing = hangUp(call).then(ok => finish(ok ? reason : 'error'));
      }
      return closing;
    }

    // Even a rejected tool attempt consumes the current turn. A pending send
    // must not resolve as permission for a newly selected desk.
    function consumeTurn() {
      turn++;
      lastTyped = '';
      revokeConsent?.();
    }

    function receive(event) {
      if (signal.aborted || !event) return;
      const { source, role, message } = event;
      if (typeof message !== 'string' || !message.trim()) return;
      const user = (source ?? role) === 'user';
      const text = message.trim();
      // Some transports echo typed text. Observe that caller turn only once.
      const key = user && echoKey?.(text);
      if (user && (text === sending || text === lastTyped ||
          (key && (key === echoKey(sending) || key === echoKey(lastTyped))))) return;
      if (key && recent.get(key) > now()) {
        // A genuine spoken repeat and a delayed echo can be identical.
        // Never let an ambiguous turn grant or preserve permission.
        consumeTurn();
        onRepeat?.();
        return;
      }
      lastTyped = '';
      turn++;
      if (user && !sending) unconfirmed = false;
      // Overlapping speech can stop the desk, but a yes might refer to the
      // wrong office while a typed change is still in flight.
      try { onLine(user ? 'user' : 'agent', text); }
      finally { if (user && sending) revokeConsent?.(); }
    }

    async function send(input) {
      if (signal.aborted || typeof input !== 'string') return;
      const text = input.trim();
      const version = getEditVersion();
      if (!text || text === sending || (!sending && text === lastTyped && version === lastTypedVersion)) return;
      // Even a failed correction invalidates the previous answer. An
      // overlapping stop must also invalidate the in-flight completion.
      consumeTurn();
      unconfirmed = true;
      if (sending) throw Error('A message is still being sent.');
      remember(text);
      const before = turn;
      sending = text;
      let timer;
      try {
        const result = call.sendUserMessage(text);
        if (result?.then) {
          // A stalled send has an unknown delivery state. End once, never
          // replay it, and release the UI even if the SDK never settles.
          timer = setTimeout(() => close('error'), sendTimeoutMs);
          await Promise.race([result, stopped]);
        }
      } catch {
        if (signal.aborted) return closing;
        throw Error('Could not send the message.');
      } finally {
        clearTimeout(timer);
        sending = '';
      }
      // A delayed send must not restore old consent after another reply.
      if (signal.aborted) return;
      if (turn !== before) return 'superseded';
      lastTyped = text;
      lastTypedVersion = version;
      unconfirmed = false;
      // Preserve a delivered correction or stop, but never let a delayed
      // answer restore permission after an edit, even if it was cleared.
      try { onLine('user', text); }
      finally { if (version !== getEditVersion()) revokeConsent?.(); }
    }

    let signingFailure;
    async function connect() {
      onStatus('Connecting');
      const { Conversation } = await loadSDK();
      signal.throwIfAborted();
      const response = await request('/session', {
        method: 'POST', mode: 'same-origin', headers: { 'X-Relay': 'start' }, cache: 'no-store', signal
      });
      if (!response.ok) {
        if (response.status === 429) signingFailure = 'SIGNING_BUSY';
        if (response.status === 502) signingFailure = 'SIGNING_FAILED';
        if (response.status === 504) signingFailure = 'SIGNING_TIMEOUT';
        throw Error();
      }
      const { signedUrl } = await response.json();
      signal.throwIfAborted();
      if (typeof signedUrl !== 'string') throw Error();
      const url = new URL(signedUrl);
      if (url.protocol !== 'wss:' || !url.hostname.endsWith('.elevenlabs.io') ||
          url.username || url.password || url.port || url.hash || !url.search) throw Error();
      call = await Conversation.startSession({
        signedUrl, connectionType: 'websocket',
        clientTools: { routeDesk: deskTool(routeDesk, () => signal.aborted, consumeTurn) },
        onModeChange: ({ mode }) => {
          if (!signal.aborted) onStatus(mode === 'speaking' ? 'Speaking' : 'Listening');
        },
        onConnect: () => { if (!signal.aborted) onStatus('Listening'); },
        onMessage: receive,
        onError: () => close('error'),
        onDisconnect: event => close(event?.reason === 'error' ? 'error' : 'ended', true)
      });
      // The SDK may resolve after a canceled microphone prompt.
      if (signal.aborted) await hangUp(call);
    }

    const stopped = new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    try {
      await Promise.race([connect(), stopped]);
      signal.throwIfAborted();
    } catch {
      close('error');
      cancelSignal?.throwIfAborted();
      if (signingFailure) {
        throw Object.assign(Error('Cannot start a private call. Try again later.'), { code: signingFailure });
      }
      throw Error('Cannot start a private call. Check microphone access, your server and agent setup.');
    }
    clearTimeout(deadline);
    ready = true;
    return { end: () => close(), send, hasUnconfirmedReply: () => unconfirmed };
  };
}

export const startLive = createLiveClient();
