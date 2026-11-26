import { describe, expect, it } from 'vitest';
import { type Effect, type Event, type State, initialState, transition } from './machine';

function run(events: Event[], from: State = initialState) {
  let state = from;
  const effects: Effect[] = [];
  for (const event of events) {
    const result = transition(state, event);
    state = result.state;
    effects.push(...result.effects);
  }
  return { state, effects };
}

const userSays = (text: string): Event[] => [{ type: 'speechStart' }, { type: 'transcript', text }];

describe('voice session state machine', () => {
  it('runs a full hands-free turn and returns to listening', () => {
    const { state, effects } = run([
      { type: 'start' },
      ...userSays('What is the weather?'),
      { type: 'assistantDelta', turnId: 't1', text: 'It is sunny. Bring' },
      { type: 'assistantDelta', turnId: 't1', text: ' sunglasses' },
      { type: 'assistantDone', turnId: 't1' },
      { type: 'utteranceFinished', text: 'It is sunny.' },
      { type: 'utteranceFinished', text: 'Bring sunglasses' },
    ]);
    expect(effects).toEqual([
      { type: 'startListening' },
      { type: 'sendUserTurn', turnId: 't1', text: 'What is the weather?' },
      { type: 'speak', text: 'It is sunny.' },
      { type: 'speak', text: 'Bring sunglasses' },
    ]);
    expect(state.phase).toBe('listening');
    expect(state.turnId).toBeNull();
  });

  it('keeps speaking until queued audio has played, even after the stream ends', () => {
    const { state } = run([
      { type: 'start' },
      ...userSays('Hi'),
      { type: 'assistantDelta', turnId: 't1', text: 'Hello there. ' },
      { type: 'assistantDone', turnId: 't1' },
    ]);
    expect(state.phase).toBe('speaking');
  });

  it('barge-in stops speech and reports only what was actually heard', () => {
    const { state, effects } = run([
      { type: 'start' },
      ...userSays('Tell me a story'),
      { type: 'assistantDelta', turnId: 't1', text: 'Once upon a time. There was a fox. ' },
      { type: 'utteranceFinished', text: 'Once upon a time.' },
      { type: 'speechStart' },
    ]);
    expect(effects.slice(-2)).toEqual([
      { type: 'stopSpeaking' },
      { type: 'sendInterrupt', turnId: 't1', spokenText: 'Once upon a time.' },
    ]);
    expect(state.phase).toBe('userSpeaking');
  });

  it('drops stale deltas from an interrupted turn', () => {
    const { state, effects } = run([
      { type: 'start' },
      ...userSays('First'),
      ...userSays('Actually, second'),
      { type: 'assistantDelta', turnId: 't1', text: 'Stale sentence. ' },
      { type: 'assistantDelta', turnId: 't2', text: 'Fresh sentence. ' },
    ]);
    expect(effects.filter((e) => e.type === 'speak')).toEqual([
      { type: 'speak', text: 'Fresh sentence.' },
    ]);
    expect(state.turnId).toBe('t2');
  });

  it('returns to listening when speech produced no transcript', () => {
    const { state, effects } = run([{ type: 'start' }, ...userSays('  ')]);
    expect(state.phase).toBe('listening');
    expect(effects).toEqual([{ type: 'startListening' }]);
  });

  it('stop cancels the in-flight turn and closes the mic', () => {
    const { state, effects } = run([{ type: 'start' }, ...userSays('Hi'), { type: 'stop' }]);
    expect(effects.slice(-3)).toEqual([
      { type: 'stopSpeaking' },
      { type: 'sendInterrupt', turnId: 't1', spokenText: '' },
      { type: 'stopListening' },
    ]);
    expect(state.phase).toBe('idle');
  });

  it('gives the floor back when a turn fails', () => {
    const { state } = run([
      { type: 'start' },
      ...userSays('Hi'),
      { type: 'turnFailed', turnId: 't1' },
    ]);
    expect(state.phase).toBe('listening');
  });
});
