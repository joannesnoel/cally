/**
 * Wire protocol between the mobile app and the API (JSON over WebSocket, /v1/voice).
 *
 * Text only, by design: speech recognition and synthesis happen on the device, so the
 * server never receives or produces audio.
 */
import { z } from 'zod';

export const PROTOCOL_VERSION = 1;

// ---- client -> server ------------------------------------------------------

export const SessionStart = z.object({
  type: z.literal('session.start'),
  protocol: z.literal(PROTOCOL_VERSION),
  /** Omit to start a new conversation; pass to resume one (e.g. after a reconnect). */
  conversationId: z.string().optional(),
  locale: z.string().default('en-US'),
});

/** One finished user utterance (final on-device transcript). */
export const UserTurn = z.object({
  type: z.literal('user.turn'),
  /** Client-generated, unique within the connection. Echoed on every reply message. */
  turnId: z.string().min(1),
  text: z.string().min(1),
});

/**
 * Barge-in or session stop: cancel generation for `turnId`. `spokenText` is what the user
 * actually heard before being cut off, so server-side history matches the user's experience.
 */
export const TurnInterrupt = z.object({
  type: z.literal('turn.interrupt'),
  turnId: z.string().min(1),
  spokenText: z.string(),
});

export const ClientMessage = z.discriminatedUnion('type', [SessionStart, UserTurn, TurnInterrupt]);
export type ClientMessage = z.infer<typeof ClientMessage>;
/** Shape accepted when sending (fields with defaults are optional). */
export type ClientMessageInput = z.input<typeof ClientMessage>;

// ---- server -> client ------------------------------------------------------

export const SessionReady = z.object({
  type: z.literal('session.ready'),
  conversationId: z.string(),
});

export const AssistantDelta = z.object({
  type: z.literal('assistant.delta'),
  turnId: z.string(),
  text: z.string(),
});

export const AssistantDone = z.object({
  type: z.literal('assistant.done'),
  turnId: z.string(),
});

export const ServerError = z.object({
  type: z.literal('error'),
  code: z.enum(['bad_message', 'no_session', 'llm_failed', 'refused']),
  message: z.string(),
  turnId: z.string().optional(),
});

export const ServerMessage = z.discriminatedUnion('type', [
  SessionReady,
  AssistantDelta,
  AssistantDone,
  ServerError,
]);
export type ServerMessage = z.infer<typeof ServerMessage>;
