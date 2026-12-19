import type { User } from "../types";

export type View = "chat" | "subagents";

interface HeaderProps {
  user: User;
  view: View;
  onNavigate: (view: View) => void;
  onLogout: () => void;
}

export function Header({ user, view, onNavigate, onLogout }: HeaderProps) {
  return (
    <header className="app-header">
      <h1 className="brand">Subagent RBAC</h1>
      <nav className="nav" aria-label="Primary">
        <button
          type="button"
          className={`nav-tab${view === "chat" ? " active" : ""}`}
          aria-current={view === "chat" ? "page" : undefined}
          onClick={() => onNavigate("chat")}
        >
          Chat
        </button>
        <button
          type="button"
          className={`nav-tab${view === "subagents" ? " active" : ""}`}
          aria-current={view === "subagents" ? "page" : undefined}
          onClick={() => onNavigate("subagents")}
        >
          Subagents
        </button>
      </nav>
      <div className="user-bar">
        <span className="user-identity">
          <span className="user-name">{user.name}</span>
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
        </span>
        <button type="button" className="btn btn-secondary" onClick={onLogout}>
          Log out
        </button>
      </div>
    </header>
  );
}
