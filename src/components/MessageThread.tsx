import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/services/api";
import type { ChatMessage } from "@/services/messagingService";

const REFRESH_MS = 15_000;

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const problem = (err: unknown) =>
  err instanceof ApiError ? err.message : "That didn't work. Please try again.";

interface Props {
  /** Which side of the conversation is looking at it. */
  viewer: "staff" | "client";
  /** Both must stay the same function between renders. Use a new `key` per conversation. */
  load: () => Promise<{ data: ChatMessage[] }>;
  send: (content: string) => Promise<ChatMessage>;
  onActivity?: () => void;
  emptyText: string;
}

/** One conversation between a client and the team, used by both sides. */
export function MessageThread({ viewer, load, send, onActivity, emptyText }: Props) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const activity = useRef(onActivity);
  activity.current = onActivity;

  const refresh = useCallback(async () => {
    const { data } = await load();
    setMessages(data);
    activity.current?.();
  }, [load]);

  useEffect(() => {
    refresh().catch((err) => setError(problem(err)));
    const timer = setInterval(() => {
      // A failed refresh is retried on the next turn, so it needs no message.
      if (!document.hidden) refresh().catch(() => undefined);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const lastId = messages?.[messages.length - 1]?.id;
  useEffect(() => {
    // Scroll only the list, never the whole page.
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [lastId]);

  const submit = async () => {
    const content = draft.trim();
    if (!content || sending) return;
    setSending(true);
    setError(null);
    try {
      await send(content);
      setDraft("");
      await refresh();
    } catch (err) {
      setError(problem(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={list} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
        {messages === null && !error && <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-muted-foreground" />}
        {messages?.length === 0 && <p className="mt-8 text-center text-sm text-muted-foreground">{emptyText}</p>}
        {messages?.map((m) => {
          const mine = m.fromStaff === (viewer === "staff");
          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[80%] rounded-lg px-3 py-2 ${mine ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                <p className="whitespace-pre-wrap break-words text-sm">{m.content}</p>
                <p className={`mt-1 text-right text-xs ${mine ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
                  {when(m.createdAt)}
                  {mine && (m.readAt ? " · Read" : " · Sent")}
                </p>
              </div>
            </div>
          );
        })}
      </div>
      {error && <p role="alert" className="px-4 pb-2 text-sm text-destructive">{error}</p>}
      <form
        className="flex items-end gap-2 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Textarea
          aria-label="Your message"
          placeholder="Write a message"
          className="min-h-[44px] resize-none"
          rows={2}
          maxLength={4000}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <Button type="submit" size="icon" className="shrink-0" aria-label="Send message" disabled={sending || !draft.trim()}>
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </form>
    </div>
  );
}
