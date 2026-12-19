import ReactMarkdown from "react-markdown";
import { formatValue } from "../messages";
import type { ToolCallView } from "../types";

interface ToolCallCardProps {
  toolCall: ToolCallView;
}

const STATUS_LABEL: Record<ToolCallView["status"], string> = {
  running: "Running…",
  done: "Done",
  error: "Error",
};

export function ToolCallCard({ toolCall }: ToolCallCardProps) {
  const { name, args, result, status } = toolCall;
  return (
    <details className="tool-card">
      <summary className="tool-summary">
        <span className="tool-name">{name}</span>
        <span className={`tool-status tool-status-${status}`}>{STATUS_LABEL[status]}</span>
      </summary>
      <div className="tool-body">
        <div className="tool-section">
          <div className="tool-label">Arguments</div>
          <pre className="tool-pre">{formatValue(args)}</pre>
        </div>
        <div className="tool-section">
          <div className="tool-label">Result</div>
          {result === undefined ? (
            <p className="muted small tool-pending">
              {status === "running" ? "Waiting for result…" : "(no result)"}
            </p>
          ) : result === "" ? (
            <p className="muted small tool-pending">(empty)</p>
          ) : (
            <div className="tool-markdown message-markdown">
              <ReactMarkdown>{result}</ReactMarkdown>
            </div>
          )}
        </div>
      </div>
    </details>
  );
}
