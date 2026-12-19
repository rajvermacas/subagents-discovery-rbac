import type { Subagent, ThreadSummary } from "../types";

interface ThreadSidebarProps {
  threads: ThreadSummary[];
  loading: boolean;
  error: string | null;
  activeThreadId: string | null;
  subagents: Subagent[];
  onSelect: (thread: ThreadSummary) => void;
  onNewChat: () => void;
  onRetry: () => void;
}

function targetLabelFor(target: string, subagents: Subagent[]): string {
  if (target === "orchestrator") return "Deep agent";
  if (!target) return "Unknown target";
  return subagents.find((s) => s.assistantId === target)?.name ?? "Deleted subagent";
}

function formatTime(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ThreadSidebar({
  threads,
  loading,
  error,
  activeThreadId,
  subagents,
  onSelect,
  onNewChat,
  onRetry,
}: ThreadSidebarProps) {
  return (
    <aside className="sidebar" aria-label="Chat threads">
      <div className="sidebar-header">
        <h2 className="sidebar-title">Chats</h2>
        <button type="button" className="btn btn-primary btn-block" onClick={onNewChat}>
          New chat
        </button>
      </div>

      <div className="sidebar-body">
        {loading && threads.length === 0 && (
          <p className="status-text" role="status">
            Loading chats…
          </p>
        )}

        {error && (
          <div className="alert alert-error alert-stack" role="alert">
            <p>Could not load chats: {error}</p>
            <button type="button" className="btn btn-small" onClick={onRetry}>
              Retry
            </button>
          </div>
        )}

        {!loading && !error && threads.length === 0 && (
          <p className="muted sidebar-empty">No chats yet. Start a new chat.</p>
        )}

        {threads.length > 0 && (
          <ul className="thread-list">
            {threads.map((thread) => {
              const active = thread.id === activeThreadId;
              const label = targetLabelFor(thread.target, subagents);
              const time = formatTime(thread.updatedAt);
              return (
                <li key={thread.id}>
                  <button
                    type="button"
                    className={`thread-item${active ? " active" : ""}`}
                    aria-current={active ? "true" : undefined}
                    onClick={() => onSelect(thread)}
                  >
                    <span className="thread-title">
                      {thread.title || thread.id.slice(-6)}
                    </span>
                    <span className="thread-meta">
                      {label}
                      {time ? ` · ${time}` : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
