import { useEffect, useState } from "react";
import { devLogin, errorDetail, listDevUsers } from "../api";
import type { Session, User } from "../types";

interface LoginProps {
  onLogin: (session: Session) => void;
}

export function Login({ onLogin }: LoginProps) {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pendingUserId, setPendingUserId] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listDevUsers()
      .then((list) => {
        if (!cancelled) setUsers(list);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorDetail(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  async function handlePick(user: User) {
    setPendingUserId(user.id);
    setLoginError(null);
    try {
      const session = await devLogin(user.id);
      onLogin(session);
    } catch (err) {
      setLoginError(errorDetail(err));
      setPendingUserId(null);
    }
  }

  return (
    <main id="main" className="login-page">
      <section className="login-card" aria-labelledby="login-heading">
        <p className="eyebrow">Local development</p>
        <h1 id="login-heading">Subagent RBAC</h1>
        <p className="muted">
          Choose a dev user to sign in. The access token for this tab is kept in{" "}
          <code>sessionStorage</code>.
        </p>

        {loading && (
          <p className="status-text" role="status">
            Loading dev users…
          </p>
        )}

        {!loading && error && (
          <div className="alert alert-error" role="alert">
            <p>Could not load dev users: {error}</p>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => setAttempt((value) => value + 1)}
            >
              Retry
            </button>
          </div>
        )}

        {!loading && !error && users.length === 0 && (
          <p className="muted">No dev users are available.</p>
        )}

        {!loading && !error && users.length > 0 && (
          <ul className="user-list">
            {users.map((user) => {
              const pending = pendingUserId === user.id;
              const roleText = user.roles.length > 0 ? user.roles.join(", ") : "no roles";
              return (
                <li key={user.id}>
                  <button
                    type="button"
                    className="user-card"
                    onClick={() => void handlePick(user)}
                    disabled={pendingUserId !== null}
                    aria-label={`Sign in as ${user.name} (${roleText})`}
                  >
                    <span className="user-card-name">{user.name}</span>
                    <span className="user-card-id">{user.id}</span>
                    <span className="badge-row">
                      {user.roles.length > 0 ? (
                        user.roles.map((role) => (
                          <span key={role} className="badge">
                            {role}
                          </span>
                        ))
                      ) : (
                        <span className="muted small">No roles</span>
                      )}
                    </span>
                    {pending && <span className="user-card-pending">Signing in…</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {loginError && (
          <div className="alert alert-error" role="alert">
            <p>
              <strong>Sign-in failed:</strong> {loginError}
            </p>
          </div>
        )}
      </section>
    </main>
  );
}
