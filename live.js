// Accept only the two fields in the client-tool schema. Never forward a
// free-text utterance or an unexpected field into the desk or its log.
export function deskTool(routeDesk, isClosed) {
  const unavailable = JSON.stringify({
    status: 'unavailable', connected: false, message: 'Cannot verify desk availability. Do not claim a transfer.'
  });
  return async params => {
    try {
      if (isClosed() || !params || typeof params !== 'object' || Array.isArray(params) ||
          Object.keys(params).length !== 2 || !Object.hasOwn(params, 'topic') ||
          !Object.hasOwn(params, 'action')) return unavailable;
      const { topic, action } = params;
      if (!['tap', 'army', 'service', 'employer', 'status'].includes(topic) ||
          !['check', 'transfer', 'note', 'decline'].includes(action)) return unavailable;
      const result = routeDesk({ topic, action });
      return typeof result?.status === 'string' ? JSON.stringify(result) : unavailable;
    } catch {
      return unavailable;
    }
  };
}

// One client per page. Inject the SDK and signing request in offline tests.
export function createLiveClient({
  canUseMic = () => window.isSecureContext && navigator.mediaDevices?.getUserMedia,
  loadSDK = () => import('@elevenlabs/client'),
  request = (...args) => fetch(...args),
  timeoutMs = 45000, shutdownMs = 5000
} = {}) {
  let busy = false;
  return async function start({ onLine, onStatus, onEnd, routeDesk, signal: cancelSignal }) {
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
    let sending = '', lastTyped = '', turn = 0;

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

    function finish(reason) {
      busy = false;
      if (ready) {
        onStatus(reason === 'error' ? 'Live session error' : 'Ended');
        onEnd(reason);
      }
    }

    function close(reason = 'ended', remote = false) {
      if (signal.aborted) return closing;
      // Block tools, sends and callbacks before awaiting any SDK work.
      controller.abort();
      clearTimeout(deadline);
      cancelSignal?.removeEventListener('abort', cancel);
      if (!call || remote) {
        finish(reason);
      } else {
        if (ready) onStatus('Ending');
        closing = hangUp(call).then(ok => finish(ok ? reason : 'error'));
      }
      return closing;
    }

    function receive(event) {
      if (signal.aborted || !event) return;
      const { source, role, message } = event;
      if (typeof message !== 'string' || !message.trim()) return;
      const user = (source ?? role) === 'user';
      const text = message.trim();
      // Some transports echo typed text. Observe that caller turn only once.
      if (user && (text === sending || text === lastTyped)) return;
      lastTyped = '';
      turn++;
      onLine(user ? 'user' : 'agent', text);
    }

    async function send(input) {
      if (signal.aborted || typeof input !== 'string') return;
      const text = input.trim();
      if (!text || text === sending || text === lastTyped) return;
      if (sending) throw Error('A message is still being sent.');
      const before = turn;
      sending = text;
      try {
        const result = call.sendUserMessage(text);
        if (result?.then) await result;
      } catch {
        throw Error('Could not send the message.');
      } finally {
        sending = '';
      }
      // A delayed send must not restore old consent after another reply.
      if (signal.aborted || turn !== before) return;
      lastTyped = text;
      onLine('user', text);
    }

    async function connect() {
      onStatus('Connecting');
      const { Conversation } = await loadSDK();
      signal.throwIfAborted();
      const response = await request('/session', {
        method: 'POST', mode: 'same-origin', headers: { 'X-Relay': 'start' }, cache: 'no-store', signal
      });
      if (!response.ok) throw Error();
      const { signedUrl } = await response.json();
      signal.throwIfAborted();
      if (typeof signedUrl !== 'string') throw Error();
      const url = new URL(signedUrl);
      if (url.protocol !== 'wss:' || !url.hostname.endsWith('.elevenlabs.io') ||
          url.username || url.password || url.port || url.hash || !url.search) throw Error();
      call = await Conversation.startSession({
        signedUrl, connectionType: 'websocket',
        clientTools: { routeDesk: deskTool(routeDesk, () => signal.aborted) },
        onModeChange: ({ mode }) => {
          if (!signal.aborted) onStatus(mode === 'speaking' ? 'Speaking' : 'Listening');
        },
        onConnect: () => { if (!signal.aborted) onStatus('Listening'); },
        onMessage: receive,
        onError: () => close('error'),
        onDisconnect: () => close('ended', true)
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
      throw Error('Cannot start a private call. Check microphone access, your server and agent setup.');
    }
    clearTimeout(deadline);
    ready = true;
    return { end: () => close(), send };
  };
}

export const startLive = createLiveClient();
