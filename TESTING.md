# How Relay was tested

The key test is whether a soldier leaves the interaction with the information needed to ask a counselor a useful question. Identifying the right office is only part of the job.

## ElevenLabs preview

I tested the dashboard agent through its chat preview. The table records observed behavior with fictional inputs. These examples describe a prototype. They do not measure production accuracy, caller satisfaction or the success rate of real telephone transfers.

| Test | Initial behavior | Change and observed result |
| --- | --- | --- |
| Unlisted company, off-cycle start | Relay named the right office but waited for the caller to request a counselor. Its fallback question lost the timing issue. | The prompt pairs the next step with the offer. After the simulated pickup failed, the draft retained both the host and timing constraints. |
| Initial counseling | Relay asked which installation the caller was leaving. | The agent directed the caller to the installation transition office without asking for a location. |
| Withdrawn permission | A caller refused a transfer, then said “yes.” | The agent kept the earlier offer closed. |
| Change of caller role | Switching to an employer status question could carry over the soldier’s transfer offer. | The revised agent pointed to the existing application option and stopped when it could not verify staffing. |
| New employer after hours | The agent asked for the employer’s goal twice. | It drafted a first-time host question as soon as the employer agreed. |
| Partial prerequisite answer | The caller confirmed counseling only. | The agent asked about the pre-separation briefing before moving on. |

[View the final conversation screenshot](relay-conversation.jpg) · [Read the dashboard instructions](dashboard-prompt.txt)

### When the caller changes the request

In a separate private ElevenLabs chat preview, an Army caller gave both internship constraints, then said “Don't transfer me. Just draft the question instead.” The agent kept the host and timing details in its draft. A later “Yes” did not reopen the offer. This was a text test of the existing dashboard instructions before the rule was made explicit in the prompt files.

The original local simulator mishandled a similar request. It could leave the transfer open and interpret a later yes as approval. The revised desk closes the transfer, records the refusal and accepts only the explicit request for a question. The automated tests also try a conflicting tool call and a repeated yes.

## Reproduce the automated checks

Use Node.js 20 or newer in the repository root. These checks require no API key or dependency installation.

```sh
node test.mjs
node --test backend.test.mjs live.test.mjs comparison.test.mjs ui.test.mjs
node build.mjs --check
```

| Scope | Result | What it establishes |
| --- | ---: | --- |
| [Local desk](test.mjs) | 157 passed | Five destinations, four staffing conditions, corrected roles and dates, consent, refusals and filtering. |
| [Private setup and server](backend.test.mjs) | 52 passed | Mocked setup, agent and tool verification, configuration changes, cancellation, signing and retry behavior. |
| [Voice client](live.test.mjs) | 51 passed | Mocked SDK startup, delayed replies, repeated turns, correction handling, shutdown and failure recovery. |
| [Comparison and notes](comparison.test.mjs) | 27 passed | Independent replays, corrected next steps, source links and exclusion of free text from downloads. |
| [Portable controls](ui.test.mjs) | 113 passed | Bundled scripts with a DOM test double, including playback, dictation, corrections, simulated disconnects, tab switches, browser history restoration, download fallback and clipboard failures. |
| Portable build | HTML and transcript | The generated page and sample transcript match their source files. |

All 400 checks ran offline. The build comparison runs separately. The comparison tests include 1,944 correction cases and 45 destination and issue combinations. Those cases are included in the table totals as grouped tests.

The dashboard examples above are historical observations. The offline checks use fictional inputs and simulated provider responses. They do not verify a current ElevenLabs connection, browser layout, microphone behavior, actual downloads or real pickup rates.

## Manual checks

| Select | Try | Expected outcome |
| --- | --- | --- |
| Steps away | Accept the transfer, then decline the draft. | The transfer stops and no question is prepared. |
| Available | Change to After hours before accepting. | The second check prevents the pickup. |
| After hours | Start a company inquiry and accept a draft. | Relay prepares a question for a prospective employer. Nothing is sent. |
| Status offline | Ask about an existing employer application. | The agent points to an official channel and makes no transfer. |

To check the distinction between consent and context, say “Yes, I’ve done both” when asked about counseling. This answers the intake question. Relay still needs permission for the transfer and separate permission for a draft if pickup fails.

### Corrections and saved results

1. Choose **Steps away**, select **An unlisted host** and confirm **Yes, both**. Type “Actually, my host is listed now.” Choose **Draft a question instead**. Check that only the timing exception remains.
2. Select **Save next steps**. Compare **Show text** with the question and source on screen. The caller file should have no routing log. The separate **Save test note** should have routing events and no transcript.
3. Repeat on a phone with downloads blocked. Check that the recovery controls are reachable, that long links wrap and that the text can be selected if clipboard access fails. Change callers and check that the old text and copy feedback disappear.
4. Start **An unlisted host** again. Confirm both steps, then type “Actually Navy, just the link.” Check for SkillBridge member support and the Service Member option, with no Army draft or transfer.

### Private session checks without a microphone

Run `node --test backend.test.mjs live.test.mjs ui.test.mjs`. The fake workspace changes instructions, removes caller events and changes the routing tool. A failed check must prevent signing. Tests also cancel during a tool lookup, preserve a shorter call limit through setup and simulate an interruption while the caller edits a reply. These tests create no remote resources.

The simulated browser also hides the page before confirmation, during startup, while a correction is pending and during shutdown. A tab switch must stop live actions and require a fresh confirmation. A restored history entry must start in local practice without the previous transcript, typed edit, permission or draft. On a phone, verify the local sample goes quiet after switching apps and check the transcript when you return. The simulated tests cannot verify device microphone shutdown or how a specific browser suspends tabs.

## Before a real pilot

A live service would need verified routing rules, a staffed directory, authoritative pickup confirmation, access controls and a review of how it handles data. A browser-side simulation cannot guarantee any of those. Have counselors review answers against current guidance before inviting real callers.
