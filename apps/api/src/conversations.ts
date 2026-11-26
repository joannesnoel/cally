/** Conversation history. In-memory for now; swap for Postgres behind this interface. */

export interface StoredMessage {
  role: 'user' | 'assistant';
  text: string;
  /** Assistant message cut short by barge-in; `text` is only what the user heard. */
  interrupted?: boolean;
}

export interface ConversationStore {
  create(userId: string): Promise<string>;
  /** Returns null if the conversation does not exist or belongs to another user. */
  history(userId: string, conversationId: string): Promise<StoredMessage[] | null>;
  append(conversationId: string, message: StoredMessage): Promise<void>;
}

export class InMemoryConversationStore implements ConversationStore {
  private conversations = new Map<string, { userId: string; messages: StoredMessage[] }>();

  async create(userId: string): Promise<string> {
    const id = crypto.randomUUID();
    this.conversations.set(id, { userId, messages: [] });
    return id;
  }

  async history(userId: string, conversationId: string): Promise<StoredMessage[] | null> {
    const conversation = this.conversations.get(conversationId);
    return conversation?.userId === userId ? [...conversation.messages] : null;
  }

  async append(conversationId: string, message: StoredMessage): Promise<void> {
    this.conversations.get(conversationId)?.messages.push(message);
  }
}
