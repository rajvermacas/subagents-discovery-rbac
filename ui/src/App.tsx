import { useCallback, useEffect, useRef, useState } from "react";
import {
  clearSession,
  errorDetail,
  listSubagents,
  loadSession,
  saveSession,
  UNAUTHORIZED_EVENT,
} from "./api";
import { ChatView } from "./components/ChatView";
import { Header, type View } from "./components/Header";
import { Login } from "./components/Login";
import { SubagentsView } from "./components/SubagentsView";
import type { Session, Subagent } from "./types";

export default function App() {
  const [session, setSession] = useState<Session | null>(() => loadSession());
  const [view, setView] = useState<View>("chat");
  const [subagents, setSubagents] = useState<Subagent[]>([]);
  const [subagentsLoading, setSubagentsLoading] = useState(false);
  const [subagentsError, setSubagentsError] = useState<string | null>(null);
  const requestRef = useRef(0);
  const sessionTokenRef = useRef<string | null>(session?.token ?? null);
  sessionTokenRef.current = session?.token ?? null;

  const refreshSubagents = useCallback(async (): Promise<void> => {
    if (!session) return;
    requestRef.current += 1;
    const requestId = requestRef.current;
    setSubagentsLoading(true);
    setSubagentsError(null);
    try {
      const list = await listSubagents(session.token);
      if (requestRef.current === requestId) setSubagents(list);
    } catch (err) {
      if (requestRef.current === requestId) setSubagentsError(errorDetail(err));
    } finally {
      if (requestRef.current === requestId) setSubagentsLoading(false);
    }
  }, [session]);

  useEffect(() => {
    requestRef.current += 1;
    if (!session) {
      setSubagents([]);
      setSubagentsLoading(false);
      setSubagentsError(null);
      return;
    }
    void refreshSubagents();
  }, [session, refreshSubagents]);

  useEffect(() => {
    function handleUnauthorized(event: Event) {
      const token = (event as CustomEvent<{ token?: string }>).detail?.token;
      if (!token || token !== sessionTokenRef.current) return;
      requestRef.current += 1;
      sessionTokenRef.current = null;
      setSession(null);
      setView("chat");
      setSubagents([]);
      setSubagentsLoading(false);
      setSubagentsError(null);
    }
    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
  }, []);

  function handleLogin(next: Session) {
    sessionTokenRef.current = next.token;
    saveSession(next);
    setView("chat");
    setSession(next);
  }

  function handleLogout() {
    sessionTokenRef.current = null;
    clearSession();
    setSession(null);
    setView("chat");
  }

  if (!session) {
    return <Login onLogin={handleLogin} />;
  }

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <Header user={session.user} view={view} onNavigate={setView} onLogout={handleLogout} />
      <main id="main" className="main">
        {view === "chat" ? (
          <ChatView
            session={session}
            subagents={subagents}
            subagentsLoading={subagentsLoading}
            subagentsError={subagentsError}
            onRefreshSubagents={() => void refreshSubagents()}
          />
        ) : (
          <SubagentsView
            session={session}
            subagents={subagents}
            loading={subagentsLoading}
            error={subagentsError}
            onRefresh={refreshSubagents}
          />
        )}
      </main>
    </div>
  );
}
