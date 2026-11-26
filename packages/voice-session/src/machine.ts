/**
 * Turn-taking state machine for a hands-free voice session.
 *
 * Pure: `transition(state, event)` returns the next state plus the side effects to run.
 * The controller executes effects against the native voice engine and the server
 * transport, so all conversational behaviour is testable without a device.
 *
 *   idle ──start──▶ listening ──speechStart──▶ userSpeaking ──transcript──▶ thinking
 *                       ▲                           ▲                          │ first sentence
 *                       │                           │ speechStart (barge-in)   ▼
 *                       └──── reply fully spoken ───┴────────────────────── speaking
 *
 * The microphone stays open for the whole session; there is no push-to-talk.
 */
import { takeSentences } from './sentences';

export type Phase = 'idle' | 'listening' | 'userSpeaking' | 'thinking' | 'speaking';

export interface State {
  phase: Phase;
  /** Assistant turn in flight (thinking/speaking), else null. */
  turnId: string | null;
  turnCount: number;
  /** Streamed assistant text not yet forming a complete sentence. */
  buffer: string;
  /** Sentences handed to TTS that have not finished playing. */
  queued: number;
  /** Text the user has actually heard for the current turn. */
  spoken: string;
  /** Server finished streaming the current turn. */
  replyComplete: boolean;
}

export type Event =
  | { type: 'start' }
  | { type: 'stop' }
  /** VAD (on the echo-cancelled mic signal) detected sustained speech. */
  | { type: 'speechStart' }
  /** Final transcript for the utterance that just ended; empty if nothing was recognised. */
  | { type: 'transcript'; text: string }
  | { type: 'assistantDelta'; turnId: string; text: string }
  | { type: 'assistantDone'; turnId: string }
  /** TTS finished playing one queued sentence. */
  | { type: 'utteranceFinished'; text: string }
  /** The turn failed server-side; give the floor back to the user. */
  | { type: 'turnFailed'; turnId: string };

export type Effect =
  | { type: 'startListening' }
  | { type: 'stopListening' }
  | { type: 'sendUserTurn'; turnId: string; text: string }
  | { type: 'sendInterrupt'; turnId: string; spokenText: string }
  | { type: 'speak'; text: string }
  | { type: 'stopSpeaking' };

export const initialState: State = {
  phase: 'idle',
  turnId: null,
  turnCount: 0,
  buffer: '',
  queued: 0,
  spoken: '',
  replyComplete: false,
};

type Result = { state: State; effects: Effect[] };

const noTurn = { turnId: null, buffer: '', queued: 0, spoken: '', replyComplete: false };

/** Cancel the in-flight assistant turn, if any (barge-in or stop). */
function cancelTurn(state: State): Effect[] {
  if (!state.turnId) return [];
  return [
    { type: 'stopSpeaking' },
    { type: 'sendInterrupt', turnId: state.turnId, spokenText: state.spoken },
  ];
}

function settle(state: State): State {
  const finished = state.replyComplete && state.queued === 0;
  return finished ? { ...state, ...noTurn, phase: 'listening' } : state;
}

export function transition(state: State, event: Event): Result {
  const same: Result = { state, effects: [] };

  switch (event.type) {
    case 'start':
      if (state.phase !== 'idle') return same;
      return { state: { ...state, phase: 'listening' }, effects: [{ type: 'startListening' }] };

    case 'stop':
      if (state.phase === 'idle') return same;
      return {
        state: { ...state, ...noTurn, phase: 'idle' },
        effects: [...cancelTurn(state), { type: 'stopListening' }],
      };

    case 'speechStart':
      if (state.phase === 'idle' || state.phase === 'userSpeaking') return same;
      // From thinking/speaking this is a barge-in: the user takes the floor immediately.
      return {
        state: { ...state, ...noTurn, phase: 'userSpeaking' },
        effects: cancelTurn(state),
      };

    case 'transcript': {
      if (state.phase !== 'userSpeaking') return same;
      const text = event.text.trim();
      if (!text) return { state: { ...state, phase: 'listening' }, effects: [] };
      const turnCount = state.turnCount + 1;
      const turnId = `t${turnCount}`;
      return {
        state: { ...state, ...noTurn, phase: 'thinking', turnId, turnCount },
        effects: [{ type: 'sendUserTurn', turnId, text }],
      };
    }

    case 'assistantDelta': {
      // Deltas for a turn the user already interrupted are stale: drop them.
      if (event.turnId !== state.turnId) return same;
      const { sentences, rest } = takeSentences(state.buffer + event.text);
      return speakSentences({ ...state, buffer: rest }, sentences);
    }

    case 'assistantDone': {
      if (event.turnId !== state.turnId) return same;
      const tail = state.buffer.trim();
      const next = speakSentences({ ...state, buffer: '', replyComplete: true }, tail ? [tail] : []);
      return { state: settle(next.state), effects: next.effects };
    }

    case 'utteranceFinished': {
      if (state.phase !== 'speaking') return same;
      const spoken = state.spoken ? `${state.spoken} ${event.text}` : event.text;
      return { state: settle({ ...state, spoken, queued: state.queued - 1 }), effects: [] };
    }

    case 'turnFailed':
      if (event.turnId !== state.turnId) return same;
      return {
        state: { ...state, ...noTurn, phase: 'listening' },
        effects: [{ type: 'stopSpeaking' }],
      };
  }
}

function speakSentences(state: State, sentences: string[]): Result {
  if (sentences.length === 0) return { state, effects: [] };
  return {
    state: { ...state, phase: 'speaking', queued: state.queued + sentences.length },
    effects: sentences.map((text) => ({ type: 'speak', text })),
  };
}
