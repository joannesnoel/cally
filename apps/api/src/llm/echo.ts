import type { LlmProvider } from './provider';

/** Credential-free provider for local development and tests. */
export class EchoProvider implements LlmProvider {
  constructor(private delayMs = 0) {}

  async *streamReply(history: { text: string }[], signal: AbortSignal): AsyncIterable<string> {
    const last = history.at(-1)?.text ?? '';
    for (const word of `You said: ${last}. Anything else?`.split(/(?<= )/)) {
      if (this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
      if (signal.aborted) return;
      yield word;
    }
  }
}
