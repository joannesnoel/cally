import Anthropic from '@anthropic-ai/sdk';
import type { StoredMessage } from '../conversations';
import { type LlmProvider, RefusedError } from './provider';

const SYSTEM_PROMPT = `You are Cally, a personal assistant in a live, hands-free voice conversation. \
Everything you write is converted to speech on the user's phone, and the user's messages are \
speech-recognition transcripts, so they may contain mis-heard words; infer the intended meaning.

Speak the way a helpful person talks: plain sentences, no markdown, lists, emoji, or symbols \
that do not read aloud well. Keep replies short, usually one to three sentences, and offer to \
go deeper rather than front-loading detail. The user can interrupt you at any time; an earlier \
reply of yours that ends abruptly was cut off at that point, so do not repeat it unless asked.`;

export class AnthropicProvider implements LlmProvider {
  // Resolves credentials from the environment (ANTHROPIC_API_KEY or an `ant auth login` profile).
  private client = new Anthropic();

  constructor(private model = process.env.ASSISTANT_MODEL ?? 'claude-opus-5-5') {}

  async *streamReply(history: StoredMessage[], signal: AbortSignal): AsyncIterable<string> {
    const stream = this.client.beta.messages.stream(
      {
        model: this.model,
        max_tokens: 4096, // spoken replies are short by design
        system: SYSTEM_PROMPT,
        // Low effort keeps time-to-first-word down; conversational turns rarely need more.
        output_config: { effort: 'low' },
        // If a safety classifier declines, the API retries on a fallback model in the same call.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        cache_control: { type: 'ephemeral' },
        messages: history.map((message) => ({ role: message.role, content: message.text })),
      },
      { signal },
    );

    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        yield event.delta.text;
      }
    }

    const final = await stream.finalMessage();
    if (final.stop_reason === 'refusal') throw new RefusedError();
  }
}
