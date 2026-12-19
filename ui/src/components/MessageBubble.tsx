import ReactMarkdown from "react-markdown";
import type { UIMessage } from "../types";
import { ToolCallCard } from "./ToolCallCard";

interface MessageBubbleProps {
  message: UIMessage;
  targetLabel: string;
}

export function MessageBubble({ message, targetLabel }: MessageBubbleProps) {
  if (message.role === "notice") {
    return (
      <li className="message message-notice" aria-label="System notice">
        <span className="system-notice">{message.content}</span>
      </li>
    );
  }

  if (message.role === "user") {
    return (
      <li className="message message-user" aria-label="Your message">
        <div className="message-meta">You</div>
        <div className="bubble bubble-user">{message.content}</div>
      </li>
    );
  }

  const hasContent = message.content.length > 0;
  const hasTools = message.toolCalls.length > 0;
  const hasError = Boolean(message.error);

  return (
    <li className="message message-assistant" aria-label={`${targetLabel} message`}>
      <div className="message-meta">
        {targetLabel}
        {message.streaming ? " · replying…" : ""}
      </div>
      <div className="bubble bubble-assistant">
        {hasContent && (
          <div className="message-text message-markdown">
            <ReactMarkdown>{message.content}</ReactMarkdown>
          </div>
        )}

        {message.streaming && !hasContent && !hasTools && !hasError && (
          <p className="thinking">Thinking…</p>
        )}

        {!message.streaming && !hasContent && !hasTools && !hasError && (
          <p className="muted">(No response text)</p>
        )}

        {hasTools && (
          <ul className="tool-list" aria-label="Tool calls">
            {message.toolCalls.map((toolCall) => (
              <li key={toolCall.id}>
                <ToolCallCard toolCall={toolCall} />
              </li>
            ))}
          </ul>
        )}

        {hasError && (
          <div className="inline-error" role="alert">
            <strong>Error:</strong> <span>{message.error}</span>
          </div>
        )}
      </div>
    </li>
  );
}
