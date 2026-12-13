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

## Reproduce the automated checks

Use Node.js 20 or newer in the repository root. These checks require no API key or dependency installation.

```sh
node test.mjs
node --test backend.test.mjs
node build.mjs --check
```

| Scope | Result | What it establishes |
| --- | ---: | --- |
| Local desk | 61 passed | Five destinations, four staffing conditions, consent, changes of intent, refusals, input filtering examples and retained context. |
| Local integration | 17 passed | Mocked setup and retry behavior, configuration checks, signed-session handling and client-tool errors. |
| Portable build | HTML and transcript | The generated page and sample transcript match their source files. |

The first suite replays the caller messages in the screenshot against the local desk. The second uses in-memory substitutes for the ElevenLabs API. Neither suite exercises a model, microphone or real transfer. The optional SDK connection requires an independent live test in a configured workspace.

## Manual checks

| Select | Try | Expected outcome |
| --- | --- | --- |
| Steps away | Accept the transfer, then decline the draft. | The transfer stops and no question is prepared. |
| Available | Change to After hours before accepting. | The second check prevents the pickup. |
| After hours | Start a company inquiry and accept a draft. | Relay prepares a question for a prospective employer. Nothing is sent. |
| Status offline | Ask about an existing employer application. | The agent points to an official channel and makes no transfer. |

To check the distinction between consent and context, say “Yes, I’ve done both” when asked about counseling. This answers the intake question. Relay still needs permission for the transfer and separate permission for a draft if pickup fails.

## Before a real pilot

A live service would need verified routing rules, a staffed directory, authoritative pickup confirmation, access controls and a review of how it handles data. A browser-side simulation cannot guarantee any of those. Have counselors review answers against current guidance before inviting real callers.
