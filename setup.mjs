// Run on the local machine only. The state file contains resource IDs and hashes.
import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const path = file => new URL(file, import.meta.url);
const read = async file => (await readFile(path(file), 'utf8')).replace(/^\uFEFF/, '').trim();
const digest = obj => createHash('sha256').update(JSON.stringify(obj)).digest('hex');
const name = 'Relay | Transition desk (private demo)';
const stateFile = '.relay-local.json';
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(id);

export async function request(endpoint, method = 'GET', data) {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key) throw Error('Set ELEVENLABS_API_KEY in the local server environment first.');
  const response = await fetch('https://api.elevenlabs.io/v1/convai/' + endpoint, {
    method, redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  if (!response.ok) {
    // Do not log headers, URLs, credentials or service response bodies.
    const reason = ({ 401: 'Check the API key.', 403: 'Check Agents read/write permissions.',
      404: 'Check the workspace and the saved IDs.', 422: 'Check the agent and tool configuration.',
      429: 'Rate limit reached. Try again later.' })[response.status] || 'Inspect the ElevenLabs dashboard.';
    throw Error('ElevenLabs returned HTTP ' + response.status + '. ' + reason);
  }
  return response.json();
}

async function state() {
  let local;
  try { local = JSON.parse(await read(stateFile)); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw Error('Check .relay-local.json before retrying.'); }
  if (!validId(local?.toolId) || (local.agentId !== undefined && !validId(local.agentId))) {
    throw Error('Invalid saved resource IDs. Check .relay-local.json before retrying.');
  }
  return local;
}

async function save(local) {
  const tmp = stateFile + '.tmp';
  await writeFile(path(tmp), JSON.stringify(local, null, 2) + '\n', { mode: 0o600 });
  await rename(path(tmp), path(stateFile));
}

// Check the remote configuration on every connection. A saved ID alone
// cannot tell us whether someone changed the agent in the dashboard.
export async function verifiedAgentId({ api = request, load = state } = {}) {
  const local = await load();
  if (!validId(local.agentId) || !validId(local.toolId)) throw Error('Run npm run setup first.');
  const agent = await api('agents/' + local.agentId);
  const settings = agent?.platform_settings;
  const privacy = settings?.privacy;
  const tools = agent?.conversation_config?.agent?.prompt?.tool_ids;
  const seconds = agent?.conversation_config?.conversation?.max_duration_seconds;
  if (agent?.name !== name || agent.agent_id !== local.agentId ||
      !Array.isArray(tools) || tools.length !== 1 || tools[0] !== local.toolId) {
    throw Error('Expected the private Relay agent with only the routeDesk client tool.');
  }
  if (settings?.auth?.enable_auth !== true || privacy?.record_voice !== false ||
      privacy.retention_days !== 1 || privacy.delete_transcript_and_pii !== true ||
      privacy.delete_audio !== true) {
    throw Error('Check authentication, audio recording and one-day retention in ElevenLabs.');
  }
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 180 ||
      settings.call_limits?.agent_concurrency_limit !== 1 ||
      settings.call_limits.bursting_enabled !== false) {
    throw Error('Check the three-minute cap, single-call limit and disabled bursting in ElevenLabs.');
  }
  return local.agentId;
}

export async function setup({ api = request, load = state, persist = save } = {}) {
  const [prompt, opening, raw, local] = await Promise.all([
    read('prompt.txt'), read('opening.txt'), read('tool.json'), load()
  ]);
  const tool = JSON.parse(raw);
  if (!prompt || !opening || tool.name !== 'routeDesk' || tool.type !== 'client' || tool.expects_response !== true) {
    throw Error('Check prompt.txt, opening.txt and tool.json. Relay needs the blocking routeDesk client tool.');
  }
  const toolHash = digest(tool);
  const verify = () => verifiedAgentId({ api, load: async () => local });
  if (local.agentId) await verify();
  if (local.toolId) {
    const current = await api('tools/' + local.toolId);
    if (current.tool_config?.name !== 'routeDesk' || current.tool_config.type !== 'client') {
      throw Error('The saved tool differs from routeDesk. Check the workspace before updating.');
    }
  }
  if (!local.toolId || local.toolHash !== toolHash) {
    const result = local.toolId
      ? await api('tools/' + local.toolId, 'PATCH', { tool_config: tool })
      : await api('tools', 'POST', { tool_config: tool });
    if (!validId(result?.id) || (local.toolId && result.id !== local.toolId)) {
      throw Error('Unexpected tool ID. Check the dashboard before retrying.');
    }
    local.toolId = result.id;
    local.toolHash = toolHash;
    await persist(local); // A retry after an agent error reuses the tool.
  }
  const config = {
    name,
    conversation_config: {
      agent: { first_message: opening, language: 'en', prompt: { prompt, tool_ids: [local.toolId] } },
      conversation: {
        max_duration_seconds: 180,
        client_events: ['audio', 'interruption', 'ping', 'user_transcript', 'agent_response', 'client_tool_call']
      }
    },
    platform_settings: {
      auth: { enable_auth: true },
      privacy: { record_voice: false, retention_days: 1, delete_transcript_and_pii: true, delete_audio: true },
      call_limits: { agent_concurrency_limit: 1, bursting_enabled: false },
      queueing_config: { enabled: false }
    }
  };
  const agentHash = digest(config);
  if (local.agentHash !== agentHash || !local.agentId) {
    const result = local.agentId
      ? await api('agents/' + local.agentId, 'PATCH', config)
      : await api('agents/create', 'POST', config);
    if (!validId(result?.agent_id) || (local.agentId && result.agent_id !== local.agentId)) {
      throw Error('Unexpected agent ID. Check the dashboard before retrying.');
    }
    local.agentId = result.agent_id;
    local.agentHash = agentHash;
    await persist(local);
    await verify();
  }
  return local.agentId;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  setup().then(() => console.log('Relay verified. Run npm start in this terminal.')).catch(error => {
    console.error(error instanceof SyntaxError ? 'Check the JSON configuration and dashboard.' : error.message);
    process.exitCode = 1;
  });
}
