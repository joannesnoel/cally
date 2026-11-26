import type { StoredMessage } from '../conversations';

export class RefusedError extends Error {}

export interface LlmProvider {
  /** Streams the assistant reply as text deltas. Must stop promptly when `signal` aborts. */
  streamReply(history: StoredMessage[], signal: AbortSignal): AsyncIterable<string>;
}
