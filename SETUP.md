# Run Relay

Use fictional callers. All three modes simulate staffing. None can reach a real office or check a case.

| Mode | Input | What controls the outcome | Requirements |
| --- | --- | --- | --- |
| [Local practice](#local-practice) | Buttons, typing or supported local dictation | JavaScript routing rules | Browser |
| [ElevenLabs preview](#elevenlabs-preview) | Voice or chat | Instructions for a simulated desk | Your own ElevenLabs workspace |
| [Private client](#private-client) | Voice or chat | Agent plus a browser tool that enforces the handoff rules | Node.js 20+, npm and a restricted key |

## Local practice

Download and open **index.html**. Click **Play sample call**, then try different staffing conditions. The generated page includes the interface and desk logic. English voices flagged as local by the browser provide optional playback. A timed transcript works when no such voice is available.

The local demo does not contact ElevenLabs. Official guidance links open external websites. Local speech recognition depends on the browser and language pack. If you use operating system dictation instead, the operating system may process speech online. **Save test note** downloads the outcome and routing events without the conversation transcript.

To rebuild the portable page and transcript, run the following commands in the repository root.

```sh
node build.mjs
node build.mjs --check
node test.mjs
node --test backend.test.mjs live.test.mjs comparison.test.mjs ui.test.mjs
```

## ElevenLabs preview

This is the version shown in the screenshots. It uses a standalone prompt so you can reproduce the test entirely in your own dashboard.

1. In [ElevenAgents](https://elevenlabs.io/app/agents), create a blank voice agent. Set the agent to private by requiring authentication. Leave phone and external messaging channels disconnected.
2. Use [dashboard-prompt.txt](dashboard-prompt.txt) for the system prompt and [opening.txt](opening.txt) for the first message. Enable interruptions and choose an English voice. The screenshots use Eric.
3. Turn off call audio storage and file attachments. Set the maximum conversation length to 180 seconds, limit concurrency to one, disable bursting, and set a one-day retention period with transcript deletion. Check that the saved agent is private.
4. Open Preview. Send the first caller message in the [example](README.md#sample-call) and agree separately to try the transfer and prepare the question. You can also select **Start call** for microphone input. Voice and chat can use credits.
5. Repeat with a different caller or decline the handoff. Use the [test guide](TESTING.md) to compare the outcome.

The dashboard prompt supplies fictional conditions. No external tool or key is required for this path. The instructions name five types of questions and four staffing conditions. The local practice controls let you try any combination.

![Private ElevenAgents preview showing Relay ready for a voice call or chat](relay-preview.jpg)

## Private client

This optional development path creates a separate agent in your own ElevenLabs workspace. It uses [prompt.txt](prompt.txt) and [tool.json](tool.json) instead of the standalone dashboard prompt. It has offline mock coverage. Verify the SDK, permissions and live session against your account before relying on the integration.

### 1. Install dependencies

Run these commands in the repository root with Node.js 20 or newer and npm installed.

```sh
npm install
npm test
npm run build
```

### 2. Set a temporary key

Use a restricted ElevenLabs API key with agent and tool access for this workspace, including creating and reading the demo resources and requesting signed sessions. Keep it out of browser code, screenshots, shell history and version control.

**PowerShell**

```powershell
$relaySecret = Read-Host "ElevenLabs key" -AsSecureString
$env:ELEVENLABS_API_KEY = [System.Net.NetworkCredential]::new("", $relaySecret).Password
Remove-Variable relaySecret
```

**Bash**

```bash
read -rsp "ElevenLabs key " ELEVENLABS_API_KEY
echo
export ELEVENLABS_API_KEY
```

### 3. Configure and start

```sh
npm run setup
npm start
```

Open [the local desk](http://127.0.0.1:8787/), choose a staffing condition and select **Start live voice**. After you confirm, microphone audio, typed turns and simulated tool responses can reach ElevenLabs. Live sessions can consume credits. Use the local practice page to test without an account.

The setup script stores resource IDs and configuration hashes in the ignored file `.relay-local.json`. Keep it local. Subsequent runs reuse those IDs. Changes to the source configuration can replace edits made in the dashboard. If creation is interrupted, check the workspace for existing resources before trying again.

The local server binds to loopback. It checks the configured agent before requesting a signed session. The browser implements the `routeDesk` tool. The agent supplies a destination and action, and the desk checks the current offer, latest answer and simulated pickup. A browser is under the caller’s control. A real deployment would need to enforce these checks on a trusted service.

### 4. Stop

End the call and stop the local server with Ctrl+C. Run `Remove-Item Env:\ELEVENLABS_API_KEY` in PowerShell or `unset ELEVENLABS_API_KEY` in Bash. Revoke unneeded keys and remove test resources in your workspace when finished.

### References

[ElevenAgents quickstart](https://elevenlabs.io/docs/eleven-agents/quickstart) · [Client tools](https://elevenlabs.io/docs/eleven-agents/customization/tools/client-tools) · [Agent authentication](https://elevenlabs.io/docs/eleven-agents/customization/authentication) · [JavaScript client](https://elevenlabs.io/docs/eleven-agents/libraries/java-script)
