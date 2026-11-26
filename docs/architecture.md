# Cally architecture

Cally (short for Calliope, the Greek muse of eloquence) is a personal assistant SaaS built
around a hands-free voice conversation on the phone.

Status: initial plan, 2026-11-26. Sections marked **Open** are decisions still to be made or
validated on real devices.

## Product requirement that drives everything

Inside an active session the user talks to Cally hands-free: no push-to-talk, Cally
answers with on-device text-to-speech, and the user can interrupt it mid-sentence
(barge-in). That requires four things to work at once on the phone:

1. the microphone stays open for the whole session;
2. the app can tell user speech apart from the assistant's own voice coming out of the speaker;
3. the app decides by itself when the user has finished a turn;
4. speech output can be cut within a few hundred milliseconds.

Point 2 is the hard one and shapes the design: **one native component must own both the
microphone and the speaker**, so the platform's echo canceller can subtract the assistant's
voice from the mic signal. Stitching together separate off-the-shelf STT and TTS libraries
does not give that, which is why the voice pipeline is our own native module.

## Decisions

| Area | Decision | Main reason |
|---|---|---|
| Mobile platform | React Native + Expo (development builds, not Expo Go), iOS and Android | One codebase and one language (TypeScript) across app, shared logic and backend; the audio pipeline is native either way |
| Voice pipeline | A single native module, `VoiceEngine` (Swift + Kotlin), exposed to JS through one small interface | Echo cancellation needs capture and playback in the same audio session |
| VAD | Silero VAD on-device, run on the echo-cancelled signal | Small, accurate, de-facto standard |
| STT | On-device, behind the engine interface; default candidate is sherpa-onnx with a streaming or VAD-segmented model | Same behaviour on both platforms, no audio leaves the phone, no per-minute cost |
| TTS | The platform's built-in system TTS (iOS `AVSpeechSynthesizer`, Android `TextToSpeech`), driven by the engine. Bundled neural voices are an optional future upgrade, not the default | No model download, licensing or voice tuning to own; many languages for free; respects the voice the user already chose |
| Turn-taking | Pure TypeScript state machine (`packages/voice-session`), shared and unit-tested | Conversation behaviour is testable without a device |
| Device ↔ server | WebSocket carrying **text only** (`packages/protocol`) | Bidirectional (needed for interrupt), simple, cheap |
| Backend | Node + TypeScript, Fastify, one process to start | Shares protocol types with the app |
| LLM | Claude via the Anthropic SDK, streamed; model set by `ASSISTANT_MODEL` | Token streaming lets TTS start on the first sentence |
| Persistence | Postgres (not built yet; in-memory store behind an interface today) | |
| App identifier | `net.creativelogik.apps.cally` for both the iOS bundle identifier and the Android package (final) | Must not change once the app is published to the stores |

### Alternatives considered

- **Flutter**: equally viable for the audio side (sherpa-onnx ships Flutter bindings). Chose React
  Native for a single TypeScript codebase with the backend. Revisit only if the native module
  work proves materially harder under Expo.
- **Fully native (Swift + Kotlin)**: best audio control, twice the UI and logic work. The native
  module gives the same audio control where it matters.
- **Cloud speech (server-side STT/TTS or a speech-to-speech API)**: simpler client and better
  voices, but contradicts the on-device TTS requirement, adds per-minute cost and a network
  round trip to barge-in. The text-only protocol keeps the door open to a cloud voice tier later.
- **Bundled neural TTS as the default** (Kokoro or Piper voices via sherpa-onnx): a consistent,
  higher-quality voice on every device, but it adds model download size, per-voice licensing
  review and quality tuning on mid-range phones. Deferred: it can be added later as an opt-in
  voice behind the same `speak` / `stopSpeaking` interface without changing anything else.
- **Platform speech recognisers** (iOS Speech framework, Android `SpeechRecognizer`): free and
  small, but behaviour differs per platform and per Android vendor, and Android's recogniser is
  awkward for continuous listening. Kept as a possible per-platform implementation behind the
  same interface.

## On-device voice engine

```
            ┌───────────────────── VoiceEngine (native) ─────────────────────┐
 mic ──▶ echo cancel ──▶ VAD ──▶ endpointer ──▶ STT ──▶ onTranscript(text)   │
            ▲              └──▶ onSpeechStart()                              │
            │ reference signal                                               │
 speaker ◀──┴── player ◀── system TTS ◀── speak(text) / stopSpeaking()       │
            └────────────────────────────────────────────────────────────────┘
```

The JS-facing contract is `VoiceEngine` in `packages/voice-session/src/controller.ts`
(seven methods). What the native side has to do:

- **Audio session.** iOS: `AVAudioEngine` with voice processing enabled on the input node and
  TTS played through the same engine. Android: `AudioRecord` with the `VOICE_COMMUNICATION`
  source plus `AcousticEchoCanceler`, playback through `AudioTrack` in the same session.
- **Barge-in.** `onSpeechStart` fires only after sustained speech (start around 200–300 ms) in
  the echo-cancelled signal, to avoid triggering on coughs or residual echo.
- **Endpointing.** Start with a silence hangover (around 600–800 ms) after VAD speech end. A
  semantic end-of-turn model can replace it later without touching anything outside the engine.
- **TTS.** The default voice is the system synthesizer: `AVSpeechSynthesizer` on iOS and
  `TextToSpeech` on Android, using the user's system voice and language settings. For echo
  cancellation the synthesized audio should pass through the engine's own player where the
  platform allows it: on iOS by asking the synthesizer for audio buffers instead of direct
  playback; on Android either by capturing the synthesized audio or by letting `TextToSpeech`
  play with voice-communication audio attributes (to be settled in the device spike).
  Sentences are queued as they stream in; `stopSpeaking` must silence output immediately. `onUtteranceFinished` reports what was actually played, which is how the server
  learns what the user heard before an interruption.
- **Background.** iOS `audio` background mode and an Android foreground service of type
  `microphone` keep a session alive with the screen off (declared in `app.json`).
- **Models** (VAD and STT only; system TTS needs none) are downloaded on first run, not
  bundled in the app binary.

**Open (needs a device spike before committing):**

- Echo cancellation quality on loudspeaker across a range of Android devices. This is the
  largest technical risk. Fallback if it is poor on some hardware: duck or pause the mic-driven
  barge-in while speaking on those devices and require a slightly longer speech onset.
- Which STT model: latency, accuracy and size trade off differently for streaming transducers
  versus VAD-segmented offline models, and language coverage depends on the target markets.
- System TTS on Android: voice quality and behaviour vary by installed engine (Google,
  Samsung, others) and some voices need a network connection; decide whether to require
  offline voices, and which route gives working echo cancellation.
- Whether system voices are good enough, or the optional neural voice is worth adding.
- Wake word when no session is active ("Hey Cally" from a locked phone) is **out of scope** for v1;
  a session starts with one tap and is hands-free from then on.

## Session and conversation state

Two kinds of state, with one owner each:

- **Live turn state lives on the device.** `packages/voice-session` holds the state machine:
  `idle → listening → userSpeaking → thinking → speaking → listening`, with `speechStart`
  during `thinking`/`speaking` treated as barge-in. It is a pure reducer returning effects, and
  `VoiceSessionController` runs those effects against the engine and the transport.
- **Conversation history lives on the server**, keyed by `conversationId`. The client sends
  finished user turns; on barge-in it sends `turn.interrupt` with the text the user actually
  heard, and the server stores that truncated text instead of the full reply, so the model's
  view of the conversation matches the user's.

Messages (all JSON, defined with zod in `packages/protocol`):

| Direction | Message | Purpose |
|---|---|---|
| app → api | `session.start` | Open or resume a conversation |
| app → api | `user.turn` | Final transcript of one utterance |
| app → api | `turn.interrupt` | Cancel generation; report what was heard |
| api → app | `session.ready` | Conversation id |
| api → app | `assistant.delta` / `assistant.done` | Streamed reply text |
| api → app | `error` | Failure, optionally tied to a turn |

## Backend

`apps/api` today: Fastify, `GET /health`, WebSocket `/v1/voice`, an `LlmProvider` interface
with an Anthropic implementation (voice-tuned system prompt, streaming, cancellation) and an
echo implementation for development and tests, and an in-memory `ConversationStore`.

**Not built yet, in rough order:**

1. Real authentication (the current check is a shared dev token) and user accounts.
2. Postgres-backed `ConversationStore`; truncating an already-completed reply on late barge-in.
3. Reconnect and resume on the client (the protocol already carries `conversationId`).
4. Assistant capabilities: tools (calendar, email, reminders), long-term memory.
5. Subscriptions and billing, usage metering, rate limits.
6. Deployment, observability, CI.

**Open:** auth provider, hosting, and the default model (currently `claude-opus-5-5` at low
effort; measure time-to-first-sentence against cheaper, faster models before launch).

## Privacy position

Audio never leaves the device; only transcripts and replies cross the network. This is a
product property worth stating to users and should be preserved by any later change.
