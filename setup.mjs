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

export async function request(endpoint, method = 'GET', data, signal = AbortSignal.timeout(20000)) {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key) throw Error('Set ELEVENLABS_API_KEY in the local server environment first.');
  const response = await fetch('https://api.elevenlabs.io/v1/convai/' + endpoint, {
    method, redirect: 'error', signal,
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

const clientEvents = ['audio', 'interruption', 'ping', 'user_transcript', 'agent_response', 'client_tool_call'];
const normalize = value => typeof value === 'string' ? value.replaceAll('\r\n', '\n').trim() : '';
const sameValues = (values, expected) => Array.isArray(values) &&
  values.length === expected.length && expected.every(value => values.includes(value));

async function definitions(load) {
  const [prompt, opening, raw, local] = await Promise.all([
    read('prompt.txt'), read('opening.txt'), read('tool.json'), load()
  ]);
  const tool = JSON.parse(raw);
  if (!prompt || !opening || tool.name !== 'routeDesk' || tool.type !== 'client' || tool.expects_response !== true) {
    throw Error('Check prompt.txt, opening.txt and tool.json. Relay needs the blocking routeDesk client tool.');
  }
  return { prompt, opening, tool, local };
}

// Check permissions before any update. Only setup may migrate a known older
// prompt. Signing always requires the currently installed instructions.
async function checkAgent(api, { local, prompt, opening }, updating) {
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
  const { agent: voice, conversation } = agent.conversation_config;
  if (voice.language !== 'en' || !Array.isArray(conversation.client_events) ||
      !clientEvents.every(event => conversation.client_events.includes(event))) {
    throw Error('Check the private agent language and conversation events.');
  }
  if (normalize(voice.prompt.prompt) !== normalize(prompt) || normalize(voice.first_message) !== normalize(opening)) {
    const previous = agentConfig(voice.prompt.prompt, voice.first_message, local.toolId);
    if (!updating || digest(previous) !== local.agentHash) {
      throw Error('The private agent instructions differ. Review the dashboard and local files before setup.');
    }
  }
  return seconds;
}

async function checkTool(api, { local, tool }, updating = false) {
  const current = await api('tools/' + local.toolId);
  const config = current?.tool_config;
  const schema = config?.parameters;
  // Only migrate an exact prior local definition. Unknown dashboard changes
  // need review, even if the ID and display name still match.
  const previous = updating && config && digest(config) === local.toolHash;
  const fields = Object.keys(tool.parameters.properties);
  if (current?.id !== local.toolId || config?.type !== 'client' || config.name !== tool.name ||
      config.expects_response !== true || config.response_timeout_secs !== tool.response_timeout_secs ||
      (config.execution_mode !== undefined && config.execution_mode !== 'immediate') ||
      (config.interruption_mode !== undefined && config.interruption_mode !== 'allow') ||
      (!previous && normalize(config.description) !== normalize(tool.description)) ||
      schema?.type !== 'object' || !sameValues(schema.required, tool.parameters.required) ||
      !sameValues(Object.keys(schema.properties || {}), fields) ||
      !fields.every(field => {
        const actual = schema.properties[field], expected = tool.parameters.properties[field];
        return actual?.type === expected.type && sameValues(actual.enum, expected.enum) &&
          (previous || normalize(actual.description) === normalize(expected.description));
      })) {
    throw Error('The saved routeDesk tool differs. Review the private client tool and tool.json.');
  }
}

export async function verifiedAgentId({ api = request, load = state } = {}) {
  const files = await definitions(load);
  await checkAgent(api, files, false);
  await checkTool(api, files);
  return files.local.agentId;
}

export async function setup({ api = request, load = state, persist = save } = {}) {
  const files = await definitions(load);
  const { prompt, opening, tool, local } = files;
  const toolHash = digest(tool);
  const seconds = local.agentId ? await checkAgent(api, files, true) : 180;
  if (local.toolId) await checkTool(api, files, true);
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
    await checkTool(api, files);
  }
  const config = agentConfig(prompt, opening, local.toolId);
  // Hash the local template independently of a stricter dashboard cap.
  const agentHash = digest(config);
  config.conversation_config.conversation.max_duration_seconds = seconds;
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
    await checkAgent(api, files, false);
  }
  return local.agentId;
}

function agentConfig(prompt, opening, toolId) {
  return {
    name,
    conversation_config: {
      agent: { first_message: opening, language: 'en', prompt: { prompt, tool_ids: [toolId] } },
      conversation: {
        max_duration_seconds: 180,
        client_events: [...clientEvents]
      }
    },
    platform_settings: {
      auth: { enable_auth: true },
      privacy: { record_voice: false, retention_days: 1, delete_transcript_and_pii: true, delete_audio: true },
      call_limits: { agent_concurrency_limit: 1, bursting_enabled: false },
      queueing_config: { enabled: false }
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  setup().then(() => console.log('Relay verified. Run npm start in this terminal.')).catch(error => {
    console.error(error instanceof SyntaxError ? 'Check the JSON configuration and dashboard.' : error.message);
    process.exitCode = 1;
  });
}
