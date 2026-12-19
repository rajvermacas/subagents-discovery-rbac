import type { Subagent } from "../types";

interface TargetPickerProps {
  subagents: Subagent[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onPick: (target: string) => void;
  onCancel: () => void;
}

export function TargetPicker({
  subagents,
  loading,
  error,
  onRetry,
  onPick,
  onCancel,
}: TargetPickerProps) {
  return (
    <div className="picker">
      <div className="picker-inner">
        <div className="section-heading">
          <div>
            <h2>New chat</h2>
            <p className="muted">
              Choose who should respond in this thread. The target is stored with the thread and
              stays fixed for its lifetime.
            </p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
        </div>

        <section aria-labelledby="pick-deep-agent">
          <h3 id="pick-deep-agent" className="group-title">
            Built-in
          </h3>
          <ul className="target-list">
            <li>
              <button type="button" className="target-card" onClick={() => onPick("orchestrator")}>
                <span className="target-card-title">Deep agent</span>
                <span className="target-card-desc">
                  Orchestrator that can discover and delegate to subagents you are allowed to use.
                </span>
                <span className="badge-row">
                  <span className="badge badge-mode-blocking">orchestrator</span>
                </span>
              </button>
            </li>
          </ul>
        </section>

        <section aria-labelledby="pick-subagents">
          <h3 id="pick-subagents" className="group-title">
            Subagents visible to you
          </h3>

          {loading && (
            <p className="status-text" role="status">
              Loading subagents…
            </p>
          )}

          {!loading && error && (
            <div className="alert alert-error" role="alert">
              <p>Could not load subagents: {error}</p>
              <button type="button" className="btn btn-small" onClick={onRetry}>
                Retry
              </button>
            </div>
          )}

          {!loading && !error && subagents.length === 0 && (
            <p className="muted">
              No subagents are visible to you yet. You can create one on the Subagents tab.
            </p>
          )}

          {subagents.length > 0 && (
            <ul className="target-list">
              {subagents.map((subagent) => (
                <li key={subagent.assistantId}>
                  <button
                    type="button"
                    className="target-card"
                    onClick={() => onPick(subagent.assistantId)}
                  >
                    <span className="target-card-title">{subagent.name}</span>
                    <span className="target-card-desc">
                      {subagent.description || "No description"}
                    </span>
                    <span className="badge-row">
                      <span className={`badge badge-mode-${subagent.mode}`}>{subagent.mode}</span>
                      {subagent.model && <span className="badge">{subagent.model}</span>}
                      {subagent.roles.length > 0 ? (
                        subagent.roles.map((role) => (
                          <span key={role} className="badge badge-role">
                            shared: {role}
                          </span>
                        ))
                      ) : (
                        <span className="badge">private</span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
