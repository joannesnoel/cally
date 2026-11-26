import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { type ConversationStore, InMemoryConversationStore } from './conversations';
import type { LlmProvider } from './llm/provider';
import { handleVoiceSession } from './voiceSession';

export interface ServerOptions {
  llm: LlmProvider;
  store?: ConversationStore;
  /** Placeholder auth: maps a bearer token to a user id. Replace with real identity. */
  authenticate: (token: string | undefined) => string | null;
  logger?: boolean;
}

export async function buildServer(options: ServerOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? true });
  const store = options.store ?? new InMemoryConversationStore();
  await app.register(websocket);

  app.get('/health', async () => ({ ok: true }));

  app.get('/v1/voice', { websocket: true }, (socket, request) => {
    // React Native's WebSocket can set headers; the query fallback is for tooling.
    const header = request.headers.authorization?.replace(/^Bearer /, '');
    const token = header ?? (request.query as { token?: string }).token;
    const userId = options.authenticate(token);
    if (!userId) return socket.close(4401, 'unauthorized');
    handleVoiceSession(socket, userId, { store, llm: options.llm, log: request.log });
  });

  return app;
}
