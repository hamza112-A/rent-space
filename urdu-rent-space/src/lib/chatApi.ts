import axios from 'axios';
import { getConfig } from './runtimeConfig';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ListingCard {
  id: string;
  title: string;
  slug: string;
  category?: string | null;
  location_city?: string | null;
  pricing_daily?: number | null;
  pricing_monthly?: number | null;
  pricing_currency?: string | null;
  rating_average?: number | null;
}

export interface ChatResponse {
  reply: string;
  listings: ListingCard[];
  session_id: string;
}

type ChatLanguage = 'en' | 'ur';

const CHAT_API_BASE_URL = getConfig('CHAT_API_BASE_URL');

export async function sendChatMessage(
  message: string,
  history: ChatMessage[],
  sessionId: string | null,
  language: ChatLanguage
): Promise<ChatResponse> {
  const { data } = await axios.post<ChatResponse>(
    `${CHAT_API_BASE_URL}/chat`,
    { message, history, session_id: sessionId, language },
    { timeout: 30000 }
  );
  return data;
}

export async function getSessionHistory(sessionId: string): Promise<ChatMessage[]> {
  const { data } = await axios.get<{ history: ChatMessage[] }>(
    `${CHAT_API_BASE_URL}/sessions/${sessionId}/history`,
    { timeout: 10000 }
  );
  return data.history;
}

export interface StreamCallbacks {
  onToken: (text: string) => void;
  onListings: (listings: ListingCard[]) => void;
  onBlocked: (text: string) => void;
  onDone: (sessionId: string) => void;
  onError: () => void;
}

/** Consumes the SSE chat stream, calling back as events arrive. */
export async function streamChatMessage(
  message: string,
  history: ChatMessage[],
  sessionId: string | null,
  language: ChatLanguage,
  callbacks: StreamCallbacks
): Promise<void> {
  const response = await fetch(`${CHAT_API_BASE_URL}/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, history, session_id: sessionId, language }),
  });

  if (!response.ok || !response.body) {
    callbacks.onError();
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';

    for (const part of parts) {
      const line = part.trim();
      if (!line.startsWith('data:')) continue;

      let event: Record<string, unknown>;
      try {
        event = JSON.parse(line.slice(5).trim());
      } catch {
        continue;
      }

      switch (event.type) {
        case 'token':
          callbacks.onToken(event.text as string);
          break;
        case 'listings':
          callbacks.onListings(event.listings as ListingCard[]);
          break;
        case 'blocked':
          callbacks.onBlocked(event.text as string);
          break;
        case 'done':
          callbacks.onDone(event.session_id as string);
          break;
      }
    }
  }
}
