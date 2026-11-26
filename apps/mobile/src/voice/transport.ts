import { type ClientMessageInput, PROTOCOL_VERSION, ServerMessage } from '@pa/protocol';
import type { Transport } from '@pa/voice-session';

/**
 * WebSocket transport to the API. Minimal on purpose: no reconnect/resume yet
 * (the protocol supports it via `conversationId` on session.start).
 */
export class WebSocketTransport implements Transport {
  private socket: WebSocket;
  private handlers: ((message: ServerMessage) => void)[] = [];

  constructor(url: string, token: string, onStatus: (status: 'open' | 'closed') => void) {
    // Dev auth passes the token in the query; move to an Authorization header with real auth.
    this.socket = new WebSocket(`${url}/v1/voice?token=${encodeURIComponent(token)}`);
    this.socket.onopen = () => {
      this.send({ type: 'session.start', protocol: PROTOCOL_VERSION });
      onStatus('open');
    };
    this.socket.onclose = () => onStatus('closed');
    this.socket.onmessage = (event) => {
      const parsed = ServerMessage.safeParse(JSON.parse(String(event.data)));
      if (parsed.success) this.handlers.forEach((handler) => handler(parsed.data));
    };
  }

  send(message: ClientMessageInput): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  onMessage(cb: (message: ServerMessage) => void): void {
    this.handlers.push(cb);
  }

  close(): void {
    this.socket.close();
  }
}
