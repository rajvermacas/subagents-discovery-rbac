import { useEffect, useRef, useState } from "react";
import { errorDetail, listThreads } from "../api";
import { truncateThreadTitle } from "../messages";
import type { Session, Subagent, ThreadSummary } from "../types";
import { ChatThread } from "./ChatThread";
import { TargetPicker } from "./TargetPicker";
import { ThreadSidebar } from "./ThreadSidebar";

interface ChatViewProps {
  session: Session;
  subagents: Subagent[];
  subagentsLoading: boolean;
  subagentsError: string | null;
  onRefreshSubagents: () => void;
}

type Conversation =
  | { key: number; kind: "draft"; target: string }
  | { key: number; kind: "thread"; threadId: string; target: string };

function targetLabelFor(target: string, subagents: Subagent[]): string {
  if (target === "orchestrator") return "Deep agent";
  if (!target) return "Unknown target";
  return subagents.find((s) => s.assistantId === target)?.name ?? target;
}

function sortThreads(list: ThreadSummary[]): ThreadSummary[] {
  return [...list].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
}

export function ChatView({
  session,
  subagents,
  subagentsLoading,
  subagentsError,
  onRefreshSubagents,
}: ChatViewProps) {
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(true);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [threadsAttempt, setThreadsAttempt] = useState(0);

  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const nextKeyRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setThreadsLoading(true);
    setThreadsError(null);
    listThreads(session.token)
      .then((list) => {
        if (cancelled) return;
        setThreads((prev) => {
          const merged = new Map(list.map((thread) => [thread.id, thread]));
          for (const local of prev) {
            const fetched = merged.get(local.id);
            if (!fetched || (local.updatedAt || "") > (fetched.updatedAt || "")) {
              merged.set(local.id, local);
            }
          }
          return sortThreads(Array.from(merged.values()));
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) setThreadsError(errorDetail(err));
      })
      .finally(() => {
        if (!cancelled) setThreadsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [session.token, threadsAttempt]);

  function openNewChat() {
    setConversation(null);
    setActiveThreadId(null);
    setPickerOpen(true);
  }

  function pickTarget(target: string) {
    nextKeyRef.current += 1;
    setPickerOpen(false);
    setActiveThreadId(null);
    setConversation({ key: nextKeyRef.current, kind: "draft", target });
  }

  function selectThread(thread: ThreadSummary) {
    nextKeyRef.current += 1;
    setPickerOpen(false);
    setActiveThreadId(thread.id);
    setConversation({
      key: nextKeyRef.current,
      kind: "thread",
      threadId: thread.id,
      target: thread.target,
    });
  }

  function handleThreadCreated(thread: ThreadSummary) {
    setThreads((prev) => sortThreads([thread, ...prev.filter((item) => item.id !== thread.id)]));
    setActiveThreadId(thread.id);
  }

  function handleThreadActivity(threadId: string, firstMessage?: string) {
    const now = new Date().toISOString();
    const firstTitle = firstMessage ? truncateThreadTitle(firstMessage) : "";
    setThreads((prev) =>
      sortThreads(
        prev.map((item) =>
          item.id === threadId
            ? { ...item, updatedAt: now, title: firstTitle || item.title }
            : item,
        ),
      ),
    );
  }

  return (
    <div className="chat-layout">
      <ThreadSidebar
        threads={threads}
        loading={threadsLoading}
        error={threadsError}
        activeThreadId={activeThreadId}
        subagents={subagents}
        onSelect={selectThread}
        onNewChat={openNewChat}
        onRetry={() => setThreadsAttempt((value) => value + 1)}
      />

      <section className="chat-pane" aria-label="Chat">
        {pickerOpen ? (
          <TargetPicker
            subagents={subagents}
            loading={subagentsLoading}
            error={subagentsError}
            onRetry={onRefreshSubagents}
            onPick={pickTarget}
            onCancel={() => setPickerOpen(false)}
          />
        ) : conversation ? (
          <ChatThread
            key={conversation.key}
            session={session}
            target={conversation.target}
            targetLabel={targetLabelFor(conversation.target, subagents)}
            initialThreadId={conversation.kind === "thread" ? conversation.threadId : null}
            onThreadCreated={handleThreadCreated}
            onThreadActivity={handleThreadActivity}
          />
        ) : (
          <div className="empty-state">
            <h2>Start a conversation</h2>
            <p className="muted">
              Pick an existing chat from the sidebar, or start a new chat with the deep agent or
              one of your visible subagents.
            </p>
            <button type="button" className="btn btn-primary" onClick={openNewChat}>
              New chat
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
