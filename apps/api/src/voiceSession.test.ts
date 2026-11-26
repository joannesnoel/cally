import type { AddressInfo } from 'node:net';
import type { ClientMessageInput, ServerMessage } from '@pa/protocol';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { InMemoryConversationStore } from './conversations';
import { EchoProvider } from './llm/echo';
import { buildServer } from './server';

let app: FastifyInstance;
let store: InMemoryConversationStore;
let url: string;

beforeEach(async () => {
  store = new InMemoryConversationStore();
  app = await buildServer({
    llm: new EchoProvider(15),
    store,
    authenticate: (token) => (token === 'good' ? 'user-1' : null),
    logger: false,
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  url = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/v1/voice`;
});

afterEach(() => app.close());

async function connect(token = 'good') {
  const socket = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } });
  const received: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  socket.on('message', (data) => {
    received.push(JSON.parse(data.toString()));
    waiters.splice(0).forEach((wake) => wake());
  });
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
  const send = (message: ClientMessageInput) => socket.send(JSON.stringify(message));
  async function next<T extends ServerMessage['type']>(type: T) {
    for (;;) {
      const index = received.findIndex((m) => m.type === type);
      if (index >= 0) return received.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
      await new Promise<void>((resolve) => waiters.push(resolve));
    }
  }
  return { socket, send, next, received };
}

describe('/v1/voice', () => {
  it('rejects a bad token', async () => {
    const socket = new WebSocket(url, { headers: { authorization: 'Bearer nope' } });
    const code = await new Promise((resolve) => socket.once('close', resolve));
    expect(code).toBe(4401);
  });

  it('streams a reply and stores both sides of the turn', async () => {
    const { send, next, received, socket } = await connect();
    send({ type: 'session.start', protocol: 1 });
    const { conversationId } = await next('session.ready');
    send({ type: 'user.turn', turnId: 't1', text: 'hello' });
    await next('assistant.done');
    const reply = received
      .filter((m) => m.type === 'assistant.delta')
      .map((m) => m.text)
      .join('');
    expect(reply).toBe('You said: hello. Anything else?');
    expect(await store.history('user-1', conversationId)).toEqual([
      { role: 'user', text: 'hello' },
      { role: 'assistant', text: reply },
    ]);
    socket.close();
  });

  it('barge-in cancels generation and stores only what was heard', async () => {
    const { send, next, received, socket } = await connect();
    send({ type: 'session.start', protocol: 1 });
    const { conversationId } = await next('session.ready');
    send({ type: 'user.turn', turnId: 't1', text: 'tell me a long story' });
    await next('assistant.delta');
    send({ type: 'turn.interrupt', turnId: 't1', spokenText: 'You said:' });
    send({ type: 'user.turn', turnId: 't2', text: 'stop' });
    await next('assistant.done');

    expect(received.some((m) => m.type === 'assistant.done')).toBe(false); // t1 never completed
    expect(await store.history('user-1', conversationId)).toEqual([
      { role: 'user', text: 'tell me a long story' },
      { role: 'assistant', text: 'You said:', interrupted: true },
      { role: 'user', text: 'stop' },
      { role: 'assistant', text: 'You said: stop. Anything else?' },
    ]);
    socket.close();
  });

  it('requires session.start before turns', async () => {
    const { send, next, socket } = await connect();
    send({ type: 'user.turn', turnId: 't1', text: 'hello' });
    expect((await next('error')).code).toBe('no_session');
    socket.close();
  });
});
