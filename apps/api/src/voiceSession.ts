/** One WebSocket connection = one live voice session for one authenticated user. */
import { ClientMessage, type ServerMessage } from '@pa/protocol';
import type { WebSocket } from 'ws';
import type { ConversationStore, StoredMessage } from './conversations';
import { type LlmProvider, RefusedError } from './llm/provider';

export interface SessionDeps {
  store: ConversationStore;
  llm: LlmProvider;
  log: { error(obj: unknown, msg: string): void };
}

export function handleVoiceSession(socket: WebSocket, userId: string, deps: SessionDeps): void {
  let conversationId: string | null = null;
  let active: { turnId: string; abort: AbortController } | null = null;

  const send = (message: ServerMessage) => socket.send(JSON.stringify(message));

  async function generate(
    convId: string,
    turnId: string,
    history: StoredMessage[],
    abort: AbortController,
  ): Promise<void> {
    let reply = '';
    try {
      for await (const delta of deps.llm.streamReply(history, abort.signal)) {
        if (abort.signal.aborted) return;
        reply += delta;
        send({ type: 'assistant.delta', turnId, text: delta });
      }
      if (abort.signal.aborted) return;
      await deps.store.append(convId, { role: 'assistant', text: reply });
      send({ type: 'assistant.done', turnId });
    } catch (err) {
      if (abort.signal.aborted) return;
      const refused = err instanceof RefusedError;
      if (!refused) deps.log.error({ err, turnId }, 'assistant turn failed');
      send({
        type: 'error',
        code: refused ? 'refused' : 'llm_failed',
        message: refused ? 'The assistant declined this request.' : 'The assistant failed to reply.',
        turnId,
      });
    } finally {
      if (active?.abort === abort) active = null;
    }
  }

  async function onMessage(raw: string): Promise<void> {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      json = undefined;
    }
    const parsed = ClientMessage.safeParse(json);
    if (!parsed.success) {
      return send({ type: 'error', code: 'bad_message', message: parsed.error.message });
    }
    const message = parsed.data;

    if (message.type === 'session.start') {
      const requested = message.conversationId;
      const resumable = requested && (await deps.store.history(userId, requested));
      conversationId = resumable ? requested : await deps.store.create(userId);
      return send({ type: 'session.ready', conversationId });
    }

    if (!conversationId) {
      return send({ type: 'error', code: 'no_session', message: 'Send session.start first.' });
    }

    if (message.type === 'user.turn') {
      active?.abort.abort(); // a new user turn always supersedes the previous reply
      const abort = new AbortController();
      active = { turnId: message.turnId, abort };
      await deps.store.append(conversationId, { role: 'user', text: message.text });
      const history = (await deps.store.history(userId, conversationId)) ?? [];
      // Not awaited: generation must not block later messages (notably turn.interrupt).
      void generate(conversationId, message.turnId, history, abort);
      return;
    }

    // turn.interrupt: only acts while that turn is still generating. If the turn already
    // completed, the full reply stays in history even though the user heard only part of
    // it; truncating a completed message is a known gap (see docs/architecture.md).
    if (active?.turnId === message.turnId) {
      active.abort.abort();
      active = null;
      if (message.spokenText) {
        await deps.store.append(conversationId, {
          role: 'assistant',
          text: message.spokenText,
          interrupted: true,
        });
      }
    }
  }

  // Handle messages strictly in order so history writes cannot interleave.
  let queue = Promise.resolve();
  socket.on('message', (data) => {
    const raw = data.toString();
    queue = queue
      .then(() => onMessage(raw))
      .catch((err) => deps.log.error({ err }, 'message handling failed'));
  });
  socket.on('close', () => active?.abort.abort());
}
