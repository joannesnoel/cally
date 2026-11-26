/**
 * Wires the state machine to its two collaborators: the on-device voice engine and the
 * server transport. Platform-neutral; the mobile app supplies the implementations.
 */
import type { ClientMessageInput, ServerMessage } from '@pa/protocol';
import { type Effect, type Event, type State, initialState, transition } from './machine';

/**
 * On-device audio pipeline: mic capture with echo cancellation, VAD/endpointing, STT, TTS.
 * TTS defaults to the platform's system synthesizer (iOS AVSpeechSynthesizer, Android
 * TextToSpeech); the interface is engine-agnostic so other voices can be added later.
 *
 * Contract the native implementation must meet for hands-free use:
 *  - `onSpeechStart` fires on sustained speech in the *echo-cancelled* signal, including
 *    while TTS is playing (that is what makes barge-in possible).
 *  - `onTranscript` fires once per utterance, after the endpointer decides the user is done.
 *  - `speak` queues; `stopSpeaking` silences output immediately and drops the queue
 *    (no `onUtteranceFinished` for dropped or cut-off utterances).
 */
export interface VoiceEngine {
  startListening(): void;
  stopListening(): void;
  speak(text: string): void;
  stopSpeaking(): void;
  onSpeechStart(cb: () => void): void;
  onTranscript(cb: (text: string) => void): void;
  onUtteranceFinished(cb: (text: string) => void): void;
}

export interface Transport {
  send(message: ClientMessageInput): void;
  onMessage(cb: (message: ServerMessage) => void): void;
}

export class VoiceSessionController {
  private state: State = initialState;
  private listeners = new Set<(state: State) => void>();

  constructor(
    private engine: VoiceEngine,
    private transport: Transport,
  ) {
    engine.onSpeechStart(() => this.dispatch({ type: 'speechStart' }));
    engine.onTranscript((text) => this.dispatch({ type: 'transcript', text }));
    engine.onUtteranceFinished((text) => this.dispatch({ type: 'utteranceFinished', text }));
    transport.onMessage((message) => {
      if (message.type === 'assistant.delta') {
        this.dispatch({ type: 'assistantDelta', turnId: message.turnId, text: message.text });
      } else if (message.type === 'assistant.done') {
        this.dispatch({ type: 'assistantDone', turnId: message.turnId });
      } else if (message.type === 'error' && message.turnId) {
        this.dispatch({ type: 'turnFailed', turnId: message.turnId });
      }
    });
  }

  start(): void {
    this.dispatch({ type: 'start' });
  }

  stop(): void {
    this.dispatch({ type: 'stop' });
  }

  getState(): State {
    return this.state;
  }

  subscribe(listener: (state: State) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private dispatch(event: Event): void {
    const { state, effects } = transition(this.state, event);
    this.state = state;
    for (const effect of effects) this.run(effect);
    for (const listener of this.listeners) listener(state);
  }

  private run(effect: Effect): void {
    switch (effect.type) {
      case 'startListening':
        return this.engine.startListening();
      case 'stopListening':
        return this.engine.stopListening();
      case 'speak':
        return this.engine.speak(effect.text);
      case 'stopSpeaking':
        return this.engine.stopSpeaking();
      case 'sendUserTurn':
        return this.transport.send({ type: 'user.turn', turnId: effect.turnId, text: effect.text });
      case 'sendInterrupt':
        return this.transport.send({
          type: 'turn.interrupt',
          turnId: effect.turnId,
          spokenText: effect.spokenText,
        });
    }
  }
}
