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
| [Local desk](test.mjs) | 80 passed | Five destinations, four staffing conditions, corrections, consent, refusals, input filtering and retained context. |
| Local integration | 17 passed | Mocked setup and retry behavior, configuration checks, signed-session handling and client-tool errors. |
| [Voice client](live.test.mjs) | 12 passed | Mocked SDK startup, cancellation, late callbacks, repeated sends, shutdown and failure handling. |
| [Comparison and notes](comparison.test.mjs) | 6 passed | Independent replays, completed outcomes and exclusion of arbitrary text from exports. |
| [Portable controls](ui.test.mjs) | 5 passed | The bundled scripts run with a small DOM test double. Covers the comparison, stopping and skipping a sample, drafting, copying, export and reset. |
| Portable build | HTML and transcript | The generated page and sample transcript match their source files. |

These 120 checks run offline. The build comparison runs separately. The checks cannot establish browser layout, live model performance, microphone behavior or real pickup rates. The optional SDK connection requires an independent live test in a configured workspace.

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
