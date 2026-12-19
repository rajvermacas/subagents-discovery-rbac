import { useEffect, useRef, useState } from "react";
import { deleteSubagent, errorDetail } from "../api";
import type { Session, Subagent } from "../types";

interface SubagentTableProps {
  session: Session;
  subagents: Subagent[];
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void> | void;
}

export function SubagentTable({
  session,
  subagents,
  loading,
  error,
  onRefresh,
}: SubagentTableProps) {
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const deleteButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const confirmButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const restoreDeleteIdRef = useRef<string | null>(null);
  const focusHeadingAfterDeleteRef = useRef(false);

  useEffect(() => {
    if (confirmingId) {
      confirmButtonRefs.current[confirmingId]?.focus();
      return;
    }
    const restoreId = restoreDeleteIdRef.current;
    restoreDeleteIdRef.current = null;
    if (restoreId) {
      deleteButtonRefs.current[restoreId]?.focus();
    }
  }, [confirmingId]);

  useEffect(() => {
    if (deletingId === null && focusHeadingAfterDeleteRef.current) {
      focusHeadingAfterDeleteRef.current = false;
      headingRef.current?.focus();
    }
  }, [deletingId, notice, subagents]);

  useEffect(() => {
    if (deletingId !== null || loading) return;
    const restoreId = restoreDeleteIdRef.current;
    if (!restoreId) return;
    restoreDeleteIdRef.current = null;
    deleteButtonRefs.current[restoreId]?.focus();
  }, [deletingId, loading]);

  function cancelConfirm(assistantId: string) {
    restoreDeleteIdRef.current = assistantId;
    setConfirmingId(null);
  }

  async function handleDelete(subagent: Subagent) {
    setConfirmingId(null);
    setDeletingId(subagent.assistantId);
    setActionError(null);
    setNotice(null);
    try {
      await deleteSubagent(session.token, subagent.assistantId);
      setNotice(`Deleted subagent "${subagent.name}".`);
      focusHeadingAfterDeleteRef.current = true;
      await onRefresh();
    } catch (err) {
      setActionError(errorDetail(err));
      restoreDeleteIdRef.current = subagent.assistantId;
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="card" aria-labelledby="subagent-list-heading">
      <div className="section-heading">
        <div>
          <h3 id="subagent-list-heading" ref={headingRef} tabIndex={-1}>
            Visible subagents
          </h3>
          <p className="muted small">
            Subagents you own or that are shared with one of your roles.
          </p>
        </div>
        {loading && subagents.length > 0 && (
          <span className="muted small" role="status">
            Refreshing…
          </span>
        )}
      </div>

      {notice && (
        <div className="alert alert-success" role="status">
          <p>{notice}</p>
        </div>
      )}

      {actionError && (
        <div className="alert alert-error" role="alert">
          <p>
            <strong>Action failed:</strong> {actionError}
          </p>
        </div>
      )}

      {error && (
        <div className="alert alert-error" role="alert">
          <p>Could not load subagents: {error}</p>
          <button type="button" className="btn btn-small" onClick={() => void onRefresh()}>
            Retry
          </button>
        </div>
      )}

      {loading && subagents.length === 0 && (
        <p className="status-text" role="status">
          Loading subagents…
        </p>
      )}

      {!loading && !error && subagents.length === 0 && (
        <p className="empty-card">No subagents visible yet. Create one above to get started.</p>
      )}

      {subagents.length > 0 && (
        <div className="table-wrap">
          <table className="subagent-table">
            <caption className="sr-only">Subagents visible to you</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Description</th>
                <th scope="col">Mode</th>
                <th scope="col">Model</th>
                <th scope="col">Tools</th>
                <th scope="col">Shared roles</th>
                <th scope="col">Owner</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {subagents.map((subagent) => {
                const mine = subagent.owner === session.user.id;
                const isDeleting = deletingId === subagent.assistantId;
                const isConfirming = confirmingId === subagent.assistantId;
                return (
                  <tr key={subagent.assistantId}>
                    <td>
                      <span className="name-cell">
                        <span>{subagent.name}</span>
                        {mine && <span className="badge badge-mine">mine</span>}
                      </span>
                      <span className="cell-sub muted small">{subagent.assistantId.slice(0, 8)}</span>
                    </td>
                    <td className="desc-cell">{subagent.description || "—"}</td>
                    <td>
                      <span className={`badge badge-mode-${subagent.mode}`}>{subagent.mode}</span>
                    </td>
                    <td>
                      <span className="mono">{subagent.model || "—"}</span>
                    </td>
                    <td>
                      {subagent.tools.length > 0 ? (
                        <span className="badge-row">
                          {subagent.tools.map((tool) => (
                            <span key={tool} className="badge">
                              {tool}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span className="muted small">None</span>
                      )}
                    </td>
                    <td>
                      {subagent.roles.length > 0 ? (
                        <span className="badge-row">
                          {subagent.roles.map((role) => (
                            <span key={role} className="badge badge-role">
                              {role}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span className="muted small">Private</span>
                      )}
                    </td>
                    <td>
                      <span className="mono">{subagent.owner || "unknown"}</span>
                    </td>
                    <td className="actions-cell">
                      {!mine ? (
                        <span className="muted small">—</span>
                      ) : isDeleting ? (
                        <span className="muted small" role="status">
                          Deleting…
                        </span>
                      ) : isConfirming ? (
                        <div className="confirm-row">
                          <span className="small">Delete this subagent?</span>
                          <button
                            ref={(element) => {
                              confirmButtonRefs.current[subagent.assistantId] = element;
                            }}
                            type="button"
                            className="btn btn-danger btn-small"
                            onClick={() => void handleDelete(subagent)}
                            disabled={deletingId !== null}
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            className="btn btn-small"
                            onClick={() => cancelConfirm(subagent.assistantId)}
                            disabled={deletingId !== null}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          ref={(element) => {
                            deleteButtonRefs.current[subagent.assistantId] = element;
                          }}
                          type="button"
                          className="btn btn-danger-outline btn-small"
                          onClick={() => {
                            restoreDeleteIdRef.current = null;
                            setConfirmingId(subagent.assistantId);
                            setActionError(null);
                            setNotice(null);
                          }}
                          disabled={deletingId !== null || loading}
                          aria-label={`Delete subagent ${subagent.name}`}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
