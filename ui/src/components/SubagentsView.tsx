import { useEffect, useState } from "react";
import { errorDetail, getCatalog } from "../api";
import type { Catalog, Session, Subagent } from "../types";
import { SubagentForm } from "./SubagentForm";
import { SubagentTable } from "./SubagentTable";

interface SubagentsViewProps {
  session: Session;
  subagents: Subagent[];
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void> | void;
}

export function SubagentsView({
  session,
  subagents,
  loading,
  error,
  onRefresh,
}: SubagentsViewProps) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogAttempt, setCatalogAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setCatalog(null);
    setCatalogLoading(true);
    setCatalogError(null);
    getCatalog(session.token)
      .then((data) => {
        if (!cancelled) setCatalog(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setCatalogError(errorDetail(err));
      })
      .finally(() => {
        if (!cancelled) setCatalogLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [session.token, catalogAttempt]);

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-heading">
          <div>
            <h2>Subagents</h2>
            <p className="muted">
              Create subagents from the tool catalog and control who can use them. You always keep
              access to subagents you create.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void onRefresh()}
            disabled={loading}
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>

        <section className="card" aria-labelledby="create-subagent-heading">
          <div className="section-heading">
            <div>
              <h3 id="create-subagent-heading">Create subagent</h3>
              <p className="muted small">
                Pick a model, tools and sharing roles. Leave sharing empty to keep it private.
              </p>
            </div>
          </div>

          {catalogLoading && (
            <p className="status-text" role="status">
              Loading tool and model catalog…
            </p>
          )}

          {!catalogLoading && catalogError && (
            <div className="alert alert-error" role="alert">
              <p>Could not load catalog: {catalogError}</p>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => setCatalogAttempt((value) => value + 1)}
              >
                Retry
              </button>
            </div>
          )}

          {!catalogLoading && !catalogError && catalog && (
            <SubagentForm
              session={session}
              catalog={catalog}
              subagents={subagents}
              onCreated={onRefresh}
            />
          )}
        </section>

        <SubagentTable
          session={session}
          subagents={subagents}
          loading={loading}
          error={error}
          onRefresh={onRefresh}
        />
      </div>
    </div>
  );
}
