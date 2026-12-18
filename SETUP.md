# Run Relay

Use fictional callers. All three modes simulate staffing. None can reach a real office or check a case.

| Mode | Input | What controls the outcome | Requirements |
| --- | --- | --- | --- |
| [Local practice](#local-practice) | Buttons, typing or supported local dictation | JavaScript routing rules | Browser |
| [ElevenLabs preview](#elevenlabs-preview) | Voice or chat | Instructions for a simulated desk | Your own ElevenLabs workspace |
| [Private client](#private-client) | Microphone required, typing optional | Agent plus a browser tool that enforces the handoff rules | Node.js 20+, npm and a restricted key |

## Local practice

Download and open **index.html**. Click **Play sample call**, then try different staffing conditions. The generated page includes the interface and desk logic. English voices flagged as local by the browser provide optional playback. A timed transcript works when no such voice is available. Hiding the tab stops dictation and mutes spoken sample playback. The sample transcript can continue. Use the sound control to turn speech back on.

The local demo does not contact ElevenLabs. Official guidance links open external websites. Local speech recognition depends on the browser and language pack. If you use operating system dictation instead, the operating system may process speech online. On a completed result, **Copy question** copies only a prepared question. **Save next steps** includes the destination, instructions and official link. **Save test note** also includes the outcome and simulated routing log. Both use predefined wording and omit the transcript. The filter cannot identify every sensitive detail, so use fictional information throughout.

A download request does not confirm that the browser saved a file. Use **Show text** to review it or the adjacent copy button to copy the complete report. If clipboard access fails, select the displayed text manually. **New call** clears the page’s recovery controls. It cannot delete files or clear your device’s clipboard.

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
4. Open Preview. Send the first caller message in the [example](README.md#sample-call) and agree separately to try the transfer and prepare the question. Keep testing in text preview if you do not want microphone input. Voice and chat can use credits.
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

Open [the local desk](http://127.0.0.1:8787/), choose a staffing condition and select **Start live voice**. After you confirm, microphone audio, typed turns and simulated tool responses can reach ElevenLabs. The microphone stays live while you type. For a microphone-free test, stay in local practice or use a private dashboard text preview. Live sessions can consume credits. Use the local practice page to test without an account.

**When you switch tabs or apps**, Relay asks the private session to end as soon as the browser reports the page hidden. A pending connection is canceled. On return, check that the microphone indicator is off. A completed question remains available, and an unresolved offer may let you draft on the device. Voice requires a new confirmation. Navigating away from the page clears the current call. Save any next steps you need before leaving.

The setup script stores resource IDs and configuration hashes in the ignored file `.relay-local.json`. Keep it local. Subsequent runs reuse those IDs. Use only the dedicated demo resources. Keep the state file paired with its workspace. Setup can update recognized prior instructions and preserves a shorter call limit. If the saved agent or tool differs unexpectedly, review the differences before retrying. Do not substitute an existing production agent ID. If creation is interrupted, check the workspace for existing resources before trying again.

The local server binds to loopback. Before requesting a signed session it checks the private agent’s identity, authentication, recording and retention settings, call limits, English instructions, opening and required events. It also reads the attached tool and checks its ID, blocking behavior and allowed inputs against the local definition. The browser implements the `routeDesk` tool. The agent supplies a destination and action, and the desk checks the current offer, latest answer and simulated pickup. A browser is under the caller’s control. A real deployment would need to enforce these checks on a trusted service.

### If voice is unavailable

- If another start is pending, let it finish or cancel it. After a timeout, check the connection before trying again. Relay does not reconnect automatically.
- If signing fails, compare the private agent and its attached client tool with the local files. Check key permissions and confirm that the tool waits for a response. Stay in local practice while resolving differences.
- If the call drops, **Draft on device** appears only when the last confirmed request still supports a question. It does not reconnect. If a reply was unconfirmed or an edit was unsent, check the warning before using earlier details. Start a new practice call to correct them.
- Close the tab if the microphone indicator stays on after the session ends.

### 4. Stop

End the call and stop the local server with Ctrl+C. Run `Remove-Item Env:\ELEVENLABS_API_KEY` in PowerShell or `unset ELEVENLABS_API_KEY` in Bash. Revoke unneeded keys and remove test resources in your workspace when finished.

### References

[ElevenAgents quickstart](https://elevenlabs.io/docs/eleven-agents/quickstart) · [Client tools](https://elevenlabs.io/docs/eleven-agents/customization/tools/client-tools) · [Agent authentication](https://elevenlabs.io/docs/eleven-agents/customization/authentication) · [JavaScript client](https://elevenlabs.io/docs/eleven-agents/libraries/java-script)
