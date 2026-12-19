import React, { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send, X, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { streamChatMessage, getSessionHistory, type ChatMessage, type ListingCard } from '@/lib/chatApi';
import { useLanguage } from '@/contexts/LanguageContext';
import { Link } from 'react-router-dom';

interface DisplayMessage extends ChatMessage {
  listings?: ListingCard[];
}

const SESSION_STORAGE_KEY = 'chat_session_id';

const WELCOME_MESSAGE: DisplayMessage = {
  role: 'assistant',
  content: "Hi! I'm the Urdu Rent Space assistant. Ask me about listings, categories, or prices.",
};

// Minimal, safe formatting for assistant replies: line breaks + **bold**.
// No HTML injection risk since we build React nodes, never raw HTML.
const renderMessageContent = (content: string): React.ReactNode =>
  content.split('\n').map((line, lineIdx) => (
    <React.Fragment key={lineIdx}>
      {lineIdx > 0 && <br />}
      {line.split(/(\*\*[^*]+\*\*)/g).map((part, partIdx) =>
        part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
          <strong key={partIdx}>{part.slice(2, -2)}</strong>
        ) : (
          <React.Fragment key={partIdx}>{part}</React.Fragment>
        )
      )}
    </React.Fragment>
  ));

const formatPrice = (listing: ListingCard): string | null => {
  const amount = listing.pricing_daily ?? listing.pricing_monthly;
  if (amount == null) return null;
  const period = listing.pricing_daily != null ? '/day' : '/month';
  return `${listing.pricing_currency ?? 'PKR'} ${amount.toLocaleString()}${period}`;
};

const ListingResultCard: React.FC<{ listing: ListingCard }> = ({ listing }) => {
  const price = formatPrice(listing);
  return (
    <Link
      to={`/listing/${listing.id}`}
      className="block rounded-lg border border-border bg-card p-3 text-sm hover:border-primary transition-colors"
    >
      <div className="font-medium">{listing.title}</div>
      <div className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
        {listing.location_city && <span className="capitalize">{listing.location_city}</span>}
        {price && <span>{price}</span>}
        {listing.rating_average != null && listing.rating_average > 0 && (
          <span>★ {listing.rating_average.toFixed(1)}</span>
        )}
      </div>
    </Link>
  );
};

const ChatWidget: React.FC = () => {
  const { language } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<DisplayMessage[]>([WELCOME_MESSAGE]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const sessionIdRef = useRef<string | null>(
    typeof window !== 'undefined' ? localStorage.getItem(SESSION_STORAGE_KEY) : null
  );

  // Restore the conversation from the persisted session, if one exists,
  // so a page reload doesn't wipe the chat (layer 4: memory).
  useEffect(() => {
    const existingSessionId = sessionIdRef.current;
    if (!existingSessionId) return;

    getSessionHistory(existingSessionId)
      .then((history) => {
        if (history.length > 0) {
          setMessages([WELCOME_MESSAGE, ...history]);
        }
      })
      .catch(() => {
        // Session expired or unreachable — just start fresh, no need to surface an error.
      });
  }, []);

  const scrollToBottom = () => {
    requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    });
  };

  const updateLastMessage = (updater: (msg: DisplayMessage) => DisplayMessage) => {
    setMessages((prev) => {
      const next = [...prev];
      next[next.length - 1] = updater(next[next.length - 1]);
      return next;
    });
  };

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || isSending) return;

    const userMessage: DisplayMessage = { role: 'user', content: trimmed };
    const history: ChatMessage[] = messages
      .filter((m) => m !== WELCOME_MESSAGE)
      .map(({ role, content }) => ({ role, content }));

    setMessages((prev) => [...prev, userMessage, { role: 'assistant', content: '' }]);
    setInput('');
    setIsSending(true);
    scrollToBottom();

    try {
      await streamChatMessage(trimmed, history.slice(-20), sessionIdRef.current, language, {
        onToken: (text) => {
          updateLastMessage((msg) => ({ ...msg, content: msg.content + text }));
          scrollToBottom();
        },
        onListings: (listings) => {
          updateLastMessage((msg) => ({ ...msg, listings }));
        },
        onBlocked: (text) => {
          updateLastMessage(() => ({ role: 'assistant', content: text }));
        },
        onDone: (newSessionId) => {
          sessionIdRef.current = newSessionId;
          localStorage.setItem(SESSION_STORAGE_KEY, newSessionId);
        },
        onError: () => {
          updateLastMessage(() => ({
            role: 'assistant',
            content: "Sorry, I couldn't reach the assistant. Please try again.",
          }));
        },
      });
    } finally {
      setIsSending(false);
      scrollToBottom();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const lastMessage = messages[messages.length - 1];
  const showThinking = isSending && lastMessage?.role === 'assistant' && lastMessage.content === '';

  return (
    <div className="fixed bottom-5 right-5 z-50">
      {isOpen && (
        <div className="mb-3 flex h-[32rem] w-80 flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl sm:w-96">
          <div className="flex items-center justify-between border-b border-border bg-primary px-4 py-3 text-primary-foreground">
            <span className="font-semibold">Rent Space Assistant</span>
            <button
              onClick={() => setIsOpen(false)}
              aria-label="Close chat"
              className="rounded-md p-1 hover:bg-primary-foreground/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <ScrollArea className="flex-1 px-3 py-3">
            <div className="flex flex-col gap-3">
              {messages.map((msg, idx) => (
                <div
                  key={idx}
                  className={cn('flex flex-col gap-2', msg.role === 'user' ? 'items-end' : 'items-start')}
                >
                  {msg.content && (
                    <div
                      className={cn(
                        'max-w-[85%] rounded-lg px-3 py-2 text-sm',
                        msg.role === 'user'
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted text-foreground'
                      )}
                    >
                      {renderMessageContent(msg.content)}
                    </div>
                  )}
                  {msg.listings && msg.listings.length > 0 && (
                    <div className="flex w-full max-w-[85%] flex-col gap-2">
                      {msg.listings.slice(0, 5).map((listing) => (
                        <ListingResultCard key={listing.id} listing={listing} />
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {showThinking && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Thinking...
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          </ScrollArea>

          <div className="flex items-center gap-2 border-t border-border p-3">
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about listings..."
              disabled={isSending}
            />
            <Button size="icon" onClick={handleSend} disabled={isSending || !input.trim()}>
              <Send className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      <Button
        size="icon"
        className="h-14 w-14 rounded-full shadow-lg"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={isOpen ? 'Close chat' : 'Open chat'}
      >
        {isOpen ? <X className="h-6 w-6" /> : <MessageCircle className="h-6 w-6" />}
      </Button>
    </div>
  );
};

export default ChatWidget;
