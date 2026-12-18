# Relay

**A voice agent for service members navigating the transition out of the military.** Built with ElevenAgents and tested with a simulated Army internship desk.

A soldier has found a company willing to host an internship. The company is missing from the SkillBridge list, and the soldier needs to start outside the normal cycle. What should the soldier ask if the counselor can’t take the call?

[Try the local demo](#try-the-local-demo) · [Read the sample call](#sample-call) · [Recreate the agent](SETUP.md) · [Review the tests](TESTING.md)

![Relay in the ElevenLabs preview. The counselor steps away and the caller gets a question that preserves both the unlisted employer and the off-cycle start.](relay-conversation.jpg)

*ElevenLabs chat preview using a fictional caller. The agent responded live. The staffing change and transfer were simulated.*

## Why I built it

During my own Army transition, figuring out how to arrange an off-cycle fellowship was harder than it should have been. I wanted to see how much a voice agent could do for someone in that position before a counselor had to get involved.

One design decision in [ElevenLabs’ work with Ukraine’s State Employment Service](https://elevenlabs.io/blog/ukraines-employment-services) stood out to me. The agent checked that a person could answer before transferring a caller. I wanted to test the next problem. What if the counselor steps away after the caller agrees?

## What changed during testing

The first version identified the right office. When the handoff failed, it drafted a question about the unlisted employer and dropped the off-cycle start. A routing score would have counted that as a success.

I used Codex to build and refine Relay. The revised prompt keeps the caller’s timing and employer details together. The local simulator tracks each detail separately so a correction to one leaves the other intact. The screenshot above shows the dashboard version of that result. [The regression test](test.mjs) replays the same three caller messages.

## Try the local demo

1. Download [index.html](index.html) using **Download raw file**, or download the repository ZIP and extract it. Open the file in a browser.
2. Click **Compare all four outcomes**. Select **Steps away** to see the transcript and draft. **Play sample call** walks through the same scenario one turn at a time.
3. Choose **Available** in the comparison. This time the simulated counselor picks up after the caller agrees.
4. Select **An unlisted host**, confirm both steps, then select **Draft a question instead**. The routing log should show a declined transfer and a prepared question. **Copy question** copies just the wording a caller could take to a counselor.

**Try a correction.** Start **An unlisted host** again. Select **Yes, both**, then type “Actually, my host is listed now.” Choose **Draft a question instead**. The question should still mention the off-cycle start and omit the old claim about the host. For directions without a draft or transfer, choose **Just the official link** at the offer.

**Take the next step with you.** Select **Save next steps** on a completed result for the office, instructions, any prepared question and the official source. If the file never appears, select **Show text** or **Copy next steps**. For a test record that includes the simulated routing events, use **Save test note** at the bottom of the page. Neither file includes the transcript.

The desk also supports general transition counseling, non-Army SkillBridge inquiries, prospective hosts and existing employer applications. **Sources** includes a TAP office finder and guidance for checking the DIB designation on a specific opportunity.

The portable demo uses fixed routing rules and an English voice installed on the device when available. It runs without a login or an API key. The transcript also works without sound. [Set up a private ElevenLabs version](SETUP.md) to test a conversational model with a microphone.

## Sample call

This exchange comes from the ElevenLabs chat preview. Compare it with the [local simulator’s transcript](sample-transcript.txt).

**Caller**

I’m in the Army. Both transition briefings are done. My internship host isn’t listed on SkillBridge, and I need to start off cycle. Who do I call?

**Relay**

Ask the Army Career Skills Program Virtual Center for the individual internship packet and which approvals you need to start outside the normal cycle. Would you like to try a simulated transfer?

**Caller**

Yes, please.

**Relay**

The counselor in our demo just stepped away, so I stopped the transfer. Would you like a question you can use when you contact the office?

**Caller**

Yes. What should I ask?

**Relay**

My host company isn’t listed on SkillBridge and my start date falls outside the normal cycle. What paperwork and approvals do I need for an individual internship? Nothing was sent.

## What I’d pilot

I’d start at one installation. I’d ask transition counselors which questions generate repeat calls, then test Relay on that small set. The agent could explain routine steps and help a caller prepare for a conversation with a counselor. The counselor would retain responsibility for individual cases and decisions.

I’d compare the share of callers who call again about the same issue within seven days against the office’s baseline. I’d also review incorrect referrals, abandoned calls and unresolved questions. A lower callback rate alone could mean people gave up. State workforce agencies are the next place I’d test the same approach.

## Project guide

| Path | Purpose |
| --- | --- |
| [dashboard-prompt.txt](dashboard-prompt.txt) | Reproduce the conversation shown above in ElevenAgents. |
| [desk.js](desk.js) | Track caller needs, permission and simulated availability. |
| [app.js](app.js) · [screen.html](screen.html) | Display the call, local playback and routing log. |
| [prompt.txt](prompt.txt) · [tool.json](tool.json) | Define the optional client-tool version of the agent. |
| [setup.mjs](setup.mjs) · [serve.mjs](serve.mjs) · [live.js](live.js) | Configure a separate private agent and start signed browser sessions. |
| [comparison.js](comparison.js) | Compare the same request across four desks and prepare filtered caller instructions and test notes. |
| [Automated checks](TESTING.md#reproduce-the-automated-checks) | Check routing, consent, private session startup, exports and the portable controls offline. |

**Independent prototype by Parker Mitchell.** Relay has no connection to government systems, phone lines or personal records. It cannot determine eligibility, send a message or schedule an appointment. Use fictional details only. Verify current guidance with [Army CSP](https://home.army.mil/imcom/customers/career-skills-program/soldier), [SkillBridge](https://www.skillbridge.mil/contacts) or [Military OneSource](https://www.militaryonesource.mil/benefits/transition-assistance-program/).
