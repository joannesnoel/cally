# Cally

Cally is a personal assistant you talk to hands-free on your phone. The name is short for
Calliope, the Greek muse of eloquence. Speech recognition, voice activity detection and
text-to-speech run on the device; the backend only handles text. Cally speaks with the phone's built-in system voice (iOS `AVSpeechSynthesizer`,
Android `TextToSpeech`); on iOS it uses the best voice installed for the language, so download a
Premium voice in Settings › Accessibility › Spoken Content › Voices for the best result. Bundled
neural voices are a possible later upgrade, not the default.

See [docs/architecture.md](docs/architecture.md) for the design and open questions.

## Layout

| Path | What |
|---|---|
| `apps/mobile` | Expo / React Native app. Currently a development harness for the session loop |
| `apps/mobile/modules/voice-engine` | Native voice engine (Kotlin + Swift): echo-cancelled capture, speech detection, on-device STT, system TTS |
| `apps/api` | Fastify server: WebSocket voice endpoint, LLM streaming, conversation store |
| `packages/protocol` | zod schemas for the app ↔ api messages |
| `packages/voice-session` | Turn-taking state machine and controller (platform-neutral) |

## Run it

Requires Node 22+ and pnpm.

```bash
pnpm install
pnpm test          # state machine + API integration tests
pnpm typecheck

# API without any credentials (echo replies):
LLM_PROVIDER=echo pnpm dev:api
# API with Claude (needs ANTHROPIC_API_KEY; see apps/api/.env.example):
pnpm dev:api

pnpm dev:mobile    # then open on a simulator/emulator
```

### Voice

Real voice needs a development build, because the voice engine is a native module
(`apps/mobile/modules/voice-engine`):

```bash
cd apps/mobile
npx expo run:android   # needs the Android SDK; phone or emulator on Android 13+
npx expo run:ios       # needs a Mac with Xcode
```

The native engine has not been run on a device yet, and the iOS half has never been
compiled; see "Implementation status" in the architecture doc.

Without the native module (for example in Expo Go) the app falls back to a stand-in engine:
typed text acts as recognised speech and replies appear on screen. Typing while a reply is
"speaking" exercises barge-in.
