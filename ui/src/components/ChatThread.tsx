import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createThread, errorDetail, getThreadHistory, streamReply } from "../api";
import {
  applyStreamChunk,
  createAccumulator,
  nextId,
  snapshotAccumulator,
} from "../messages";
import type { Session, ThreadSummary, UIMessage } from "../types";
import { MessageBubble } from "./MessageBubble";

interface ChatThreadProps {
  session: Session;
  target: string;
  targetLabel: string;
  initialThreadId: string | null;
  onThreadCreated: (thread: ThreadSummary) => void;
  onThreadActivity: (threadId: string, firstMessage?: string) => void;
}

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error && (error.name === "AbortError" || /aborted/i.test(error.message))) {
    return true;
  }
  return false;
}

export function ChatThread({
  session,
  target,
  targetLabel,
  initialThreadId,
  onThreadCreated,
  onThreadActivity,
}: ChatThreadProps) {
  const [threadId, setThreadId] = useState<string | null>(initialThreadId);
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [historyLoading, setHistoryLoading] = useState(initialThreadId !== null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!initialThreadId) return;
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(null);
    getThreadHistory(session.token, initialThreadId)
      .then((history) => {
        if (!cancelled) setMessages(history);
      })
      .catch((err: unknown) => {
        if (!cancelled) setHistoryError(errorDetail(err));
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialThreadId, session.token, historyAttempt]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const historyBlocked = historyLoading || Boolean(historyError);
  const hasTarget = target.length > 0;
  const composerDisabled = sending || historyBlocked || !hasTarget;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = input.trim();
    if (!content || sending || !hasTarget) return;

    const isFirstMessage = messages.length === 0;
    setInput("");
    setSending(true);

    const userMessage: UIMessage = {
      id: nextId("user"),
      role: "user",
      content,
      toolCalls: [],
    };
    const assistantMessageId = nextId("assistant");
    const placeholder: UIMessage = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
      toolCalls: [],
      streaming: true,
      error: null,
    };
    setMessages((prev) => [...prev, userMessage, placeholder]);

    const acc = createAccumulator();
    const updateAssistant = (streaming: boolean) => {
      setMessages((prev) =>
        prev.map((message) =>
          message.id === assistantMessageId
            ? snapshotAccumulator(acc, message, streaming)
            : message,
        ),
      );
    };

    let activeThreadId = threadId;
    try {
      if (!activeThreadId) {
        const created = await createThread(session.token, target);
        activeThreadId = created.id;
        if (!mountedRef.current) return;
        setThreadId(activeThreadId);
        onThreadCreated(created);
      }
      if (!mountedRef.current) return;
      if (isFirstMessage) onThreadActivity(activeThreadId, content);

      const controller = new AbortController();
      abortRef.current = controller;
      for await (const chunk of streamReply(
        session.token,
        activeThreadId,
        target,
        content,
        controller.signal,
      )) {
        applyStreamChunk(acc, chunk);
        if (!mountedRef.current) break;
        updateAssistant(true);
      }
      if (mountedRef.current) onThreadActivity(activeThreadId);
    } catch (err) {
      if (!isAbortError(err)) {
        acc.error = errorDetail(err);
      }
    } finally {
      abortRef.current = null;
      if (mountedRef.current) {
        updateAssistant(false);
        setSending(false);
      }
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  }

  return (
    <div className="chat-thread">
      <header className="chat-thread-header">
        <div>
          <h2>{targetLabel}</h2>
          <p className="muted small">
            {target === "orchestrator" ? "Deep agent" : "Subagent"}
            {threadId ? ` · Thread ${threadId.slice(0, 8)}` : " · New thread"}
          </p>
        </div>
      </header>

      {!hasTarget && (
        <div className="alert alert-error chat-banner" role="alert">
          <p>
            This thread has no target recorded in its metadata, so it cannot be used. Start a new
            chat to choose a target.
          </p>
        </div>
      )}

      <div className="messages" ref={scrollRef}>
        {historyLoading && (
          <p className="status-text" role="status">
            Loading conversation history…
          </p>
        )}

        {historyError && (
          <div className="alert alert-error" role="alert">
            <p>Could not load history: {historyError}</p>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => setHistoryAttempt((value) => value + 1)}
            >
              Retry
            </button>
          </div>
        )}

        {!historyBlocked && messages.length === 0 && (
          <div className="empty-chat">
            <h3>No messages yet</h3>
            <p className="muted">
              {hasTarget
                ? `Ask ${targetLabel} something below.`
                : "Start a new chat to pick a target."}
            </p>
          </div>
        )}

        {!historyLoading && !historyError && messages.length > 0 && (
          <ol className="message-list" aria-label="Messages">
            {messages.map((message) => (
              <MessageBubble key={message.id} message={message} targetLabel={targetLabel} />
            ))}
          </ol>
        )}
      </div>

      <div className="composer-area">
        <form className="composer" onSubmit={handleSubmit} ref={formRef}>
          <label htmlFor="chat-input" className="sr-only">
            Message
          </label>
          <textarea
            id="chat-input"
            ref={textareaRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={hasTarget ? `Message ${targetLabel}…` : "No target available"}
            rows={2}
            disabled={composerDisabled}
            aria-describedby="composer-hint"
          />
          <button
            type="submit"
            className="btn btn-primary send-button"
            disabled={composerDisabled || input.trim().length === 0}
          >
            {sending ? "Sending…" : "Send"}
          </button>
        </form>
        <p id="composer-hint" className="hint">
          {historyLoading
            ? "Loading history…"
            : historyError
              ? "Retry loading history to continue this chat."
              : sending
                ? `${targetLabel} is replying…`
                : "Enter to send · Shift+Enter for a new line"}
        </p>
      </div>
    </div>
  );
}
