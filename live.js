// Accept only the two fields in the client-tool schema. Never forward a
// free-text utterance or an unexpected field into the desk or its log.
export function deskTool(routeDesk, isClosed) {
  const unavailable = JSON.stringify({
    status: 'unavailable', connected: false, message: 'Cannot verify desk availability. Do not claim a transfer.'
  });
  return async params => {
    if (isClosed() || !params || typeof params !== 'object' || Object.keys(params).length !== 2) return unavailable;
    const { topic, action } = params;
    if (typeof topic !== 'string' || typeof action !== 'string') return unavailable;
    try {
      const result = routeDesk({ topic, action });
      return typeof result?.status === 'string' ? JSON.stringify(result) : unavailable;
    } catch {
      return unavailable;
    }
  };
}

// Only called from the user's live-session button. The SDK manages the mic.
export async function startLive({ onLine, onStatus, onEnd, routeDesk }) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw Error('Use a microphone-enabled browser on the local Relay server.');
  }
  onStatus('Connecting');
  const { Conversation } = await import('@elevenlabs/client');
  const response = await fetch('/session', {
    method: 'POST', mode: 'same-origin', headers: { 'X-Relay': 'start' }, cache: 'no-store',
    signal: AbortSignal.timeout(45000)
  });
  if (!response.ok) throw Error('Cannot start a private call. Check npm run setup, your key and the server.');
  const { signedUrl } = await response.json();
  let ended = false;
  const finish = () => {
    if (ended) return;
    ended = true;
    onStatus('Ended');
    onEnd();
  };
  const call = await Conversation.startSession({
    signedUrl, connectionType: 'websocket',
    clientTools: { routeDesk: deskTool(routeDesk, () => ended) },
    onModeChange: ({ mode }) => { if (!ended) onStatus(mode === 'speaking' ? 'Speaking' : 'Listening'); },
    onConnect: () => { if (!ended) onStatus('Listening'); },
    onMessage: ({ source, role, message }) => {
      if (!ended && typeof message === 'string' && message.trim()) {
        onLine(source === 'user' || role === 'user' ? 'user' : 'agent', message);
      }
    },
    onError: () => { if (!ended) onStatus('Live session error'); },
    onDisconnect: finish
  });
  if (ended) throw Error('The call closed during connection. Check the microphone and your ElevenLabs account.');
  return {
    end: async () => {
      if (ended) return;
      try { await call.endSession(); } finally { finish(); }
    },
    send: text => {
      if (ended || typeof text !== 'string' || !text.trim()) return;
      call.sendUserMessage(text.trim());
      onLine('user', text.trim());
    }
  };
}
