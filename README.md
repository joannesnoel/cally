# Cally

Cally is a personal assistant you talk to hands-free on your phone. The name is short for
Calliope, the Greek muse of eloquence. Speech recognition, voice activity detection and
text-to-speech run on the device; the backend only handles text. Cally speaks with the phone's built-in system voice (iOS `AVSpeechSynthesizer`,
Android `TextToSpeech`); bundled neural voices are a possible later upgrade, not the default.

See [docs/architecture.md](docs/architecture.md) for the design and open questions.

## Layout

| Path | What |
|---|---|
| `apps/mobile` | Expo / React Native app. Currently a development harness for the session loop |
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

The mobile app does not capture or play audio yet. It drives the real session logic with a
stand-in voice engine: typed text acts as recognised speech and replies appear on screen.
Typing while a reply is "speaking" exercises barge-in.
