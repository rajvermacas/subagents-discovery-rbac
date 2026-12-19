import { useEffect, useRef, useState } from "react";
import { errorDetail, listThreads } from "../api";
import { compareTimestampsDesc, timestampMs, truncateThreadTitle } from "../messages";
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
  return subagents.find((s) => s.assistantId === target)?.name ?? "Deleted subagent";
}

function sortThreads(list: ThreadSummary[]): ThreadSummary[] {
  return [...list].sort((a, b) => compareTimestampsDesc(a.updatedAt, b.updatedAt));
}

interface ThreadOverlay {
  seq: number;
  createdThread?: ThreadSummary;
  patch?: { updatedAt?: string; title?: string };
}

function applyPatch(
  thread: ThreadSummary,
  patch: ThreadOverlay["patch"],
  fromServer: boolean,
): ThreadSummary {
  if (!patch) return thread;
  let next = thread;
  if (patch.updatedAt && timestampMs(patch.updatedAt) > timestampMs(thread.updatedAt)) {
    next = { ...next, updatedAt: patch.updatedAt };
  }
  if (patch.title) {
    const serverHasTitle = fromServer && thread.title !== thread.id.slice(-6);
    if (!serverHasTitle) next = { ...next, title: patch.title };
  }
  return next;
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
  const mutationSeqRef = useRef(0);
  const threadOverlayRef = useRef<Map<string, ThreadOverlay>>(new Map());

  useEffect(() => {
    let cancelled = false;
    setThreadsLoading(true);
    setThreadsError(null);
    const requestSeq = mutationSeqRef.current;
    listThreads(session.token)
      .then((list) => {
        if (cancelled) return;
        const overlay = threadOverlayRef.current;
        threadOverlayRef.current = new Map();
        const merged = new Map(list.map((thread) => [thread.id, thread]));
        for (const [id, local] of overlay) {
          const fetched = merged.get(id);
          if (fetched) {
            merged.set(id, applyPatch(fetched, local.patch, true));
          } else if (local.createdThread && local.seq > requestSeq) {
            // Only threads created locally while this fetch was in flight are
            // preserved; server omissions (deletes/evictions) stay removed.
            merged.set(id, applyPatch(local.createdThread, local.patch, false));
          }
        }
        setThreads(sortThreads(Array.from(merged.values())));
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
    const seq = mutationSeqRef.current + 1;
    mutationSeqRef.current = seq;
    const prev = threadOverlayRef.current.get(thread.id);
    threadOverlayRef.current.set(thread.id, {
      seq,
      createdThread: thread,
      patch: prev?.patch,
    });
    setThreads((prevThreads) =>
      sortThreads([thread, ...prevThreads.filter((item) => item.id !== thread.id)]),
    );
    setActiveThreadId(thread.id);
  }

  function handleThreadActivity(threadId: string, firstMessage?: string) {
    const now = new Date().toISOString();
    const firstTitle = firstMessage ? truncateThreadTitle(firstMessage) : "";
    const seq = mutationSeqRef.current + 1;
    mutationSeqRef.current = seq;
    const prev = threadOverlayRef.current.get(threadId);
    threadOverlayRef.current.set(threadId, {
      seq,
      createdThread: prev?.createdThread,
      patch: {
        ...prev?.patch,
        updatedAt: now,
        ...(firstTitle ? { title: firstTitle } : {}),
      },
    });
    setThreads((prevThreads) =>
      sortThreads(
        prevThreads.map((item) =>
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
