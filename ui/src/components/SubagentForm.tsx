import { useEffect, useRef, useState, type FormEvent } from "react";
import { createSubagent, errorDetail } from "../api";
import type { Catalog, CatalogTool, Session, Subagent, SubagentMode } from "../types";

interface SubagentFormProps {
  session: Session;
  catalog: Catalog;
  subagents: Subagent[];
  onCreated: () => Promise<void> | void;
}

type FieldKey = "name" | "description" | "systemPrompt" | "model" | "tools" | "roles";
type FieldErrors = Partial<Record<FieldKey, string>>;

const FIELD_ORDER: FieldKey[] = [
  "name",
  "model",
  "description",
  "systemPrompt",
  "tools",
  "roles",
];

const FIELD_LABELS: Record<FieldKey, string> = {
  name: "Name",
  model: "Model",
  description: "Description",
  systemPrompt: "System prompt",
  tools: "Tools",
  roles: "Shared roles",
};

const NAME_PATTERN = /^[a-z][a-z0-9-]{1,40}$/;
const DEFAULT_MODEL = "muse-ember-1.1";

function defaultModelFor(catalog: Catalog): string {
  if (catalog.models.includes(DEFAULT_MODEL)) return DEFAULT_MODEL;
  return catalog.models[0] ?? "";
}

function restrictedRolesFor(tools: CatalogTool[], selectedToolNames: string[]): string[] {
  const roles = new Set<string>();
  for (const tool of tools) {
    if (selectedToolNames.includes(tool.name) && tool.required_role) {
      roles.add(tool.required_role);
    }
  }
  return Array.from(roles);
}

export function SubagentForm({ session, catalog, subagents, onCreated }: SubagentFormProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [model, setModel] = useState(() => defaultModelFor(catalog));
  const [selectedTools, setSelectedTools] = useState<string[]>([]);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [mode, setMode] = useState<SubagentMode>("blocking");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [validationAttempt, setValidationAttempt] = useState(0);

  const nameRef = useRef<HTMLInputElement | null>(null);
  const descriptionRef = useRef<HTMLInputElement | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const modelRef = useRef<HTMLSelectElement | null>(null);
  const toolsFieldsetRef = useRef<HTMLFieldSetElement | null>(null);
  const rolesFieldsetRef = useRef<HTMLFieldSetElement | null>(null);
  const errorSummaryRef = useRef<HTMLDivElement | null>(null);
  const shouldScrollToErrorRef = useRef(false);
  const pendingFocusSummaryRef = useRef(false);

  useEffect(() => {
    if (Object.keys(fieldErrors).length > 0 && shouldScrollToErrorRef.current) {
      shouldScrollToErrorRef.current = false;
      if (pendingFocusSummaryRef.current) {
        pendingFocusSummaryRef.current = false;
        errorSummaryRef.current?.focus();
      }
      errorSummaryRef.current?.scrollIntoView({ block: "center" });
    }
  }, [fieldErrors]);

  const userRoles = Array.from(new Set(session.user.roles));
  const userRoleSet = new Set(userRoles);
  const restrictedRoles = restrictedRolesFor(catalog.tools, selectedTools);
  const restrictedOnly = restrictedRoles.length === 1 ? restrictedRoles[0] : null;
  const shareBlockedMulti = restrictedRoles.length > 1;
  const orderedErrorFields = FIELD_ORDER.filter((field) => Boolean(fieldErrors[field]));

  function clearFeedback(field?: FieldKey) {
    setSuccess(null);
    setServerError(null);
    if (field) {
      setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
    }
  }

  function handleToggleTool(toolName: string) {
    const nextTools = selectedTools.includes(toolName)
      ? selectedTools.filter((item) => item !== toolName)
      : [...selectedTools, toolName];
    const nextRestricted = restrictedRolesFor(catalog.tools, nextTools);
    let nextRoles = selectedRoles;
    if (nextRestricted.length === 1) {
      nextRoles = selectedRoles.filter((role) => role === nextRestricted[0]);
    } else if (nextRestricted.length > 1) {
      nextRoles = [];
    }
    setSelectedTools(nextTools);
    setSelectedRoles(nextRoles);
    clearFeedback();
    setFieldErrors((prev) => ({ ...prev, tools: undefined, roles: undefined }));
  }

  function handleToggleRole(role: string) {
    if (shareBlockedMulti) return;
    if (restrictedOnly !== null && role !== restrictedOnly) return;
    setSelectedRoles((prev) =>
      prev.includes(role) ? prev.filter((item) => item !== role) : [...prev, role],
    );
    clearFeedback("roles");
  }

  function validate(): FieldErrors {
    const errors: FieldErrors = {};
    const trimmedName = name.trim();
    if (!trimmedName) {
      errors.name = "Name is required.";
    } else if (!NAME_PATTERN.test(trimmedName)) {
      errors.name =
        "Use 2–41 characters: lowercase letters, digits, or hyphens, starting with a letter.";
    } else if (subagents.some((subagent) => subagent.name === trimmedName)) {
      errors.name = "A subagent with this name is already visible to you.";
    }

    if (!description.trim()) errors.description = "Description is required.";
    if (!systemPrompt.trim()) errors.systemPrompt = "System prompt is required.";
    if (!model) errors.model = "Choose a model from the catalog.";

    if (shareBlockedMulti && selectedRoles.length > 0) {
      errors.roles = "Selected tools require different roles; leave sharing empty (private).";
    } else if (restrictedOnly !== null) {
      const badRole = selectedRoles.find((role) => role !== restrictedOnly);
      if (badRole) {
        errors.roles = `A selected tool requires role "${restrictedOnly}"; only that role can be added.`;
      }
    }
    const unknownRole = selectedRoles.find((role) => !userRoleSet.has(role));
    if (unknownRole) errors.roles = `You cannot share with role "${unknownRole}".`;

    const blockedTool = catalog.tools.find(
      (tool) =>
        selectedTools.includes(tool.name) &&
        tool.required_role !== null &&
        !userRoleSet.has(tool.required_role),
    );
    if (blockedTool) {
      errors.tools = `Tool "${blockedTool.name}" requires role "${blockedTool.required_role}".`;
    }

    return errors;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerError(null);
    setSuccess(null);
    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setValidationAttempt((value) => value + 1);
      shouldScrollToErrorRef.current = true;
      pendingFocusSummaryRef.current = false;
      const controls: Record<FieldKey, HTMLElement | null> = {
        name: nameRef.current,
        model: modelRef.current,
        description: descriptionRef.current,
        systemPrompt: promptRef.current,
        tools: toolsFieldsetRef.current,
        roles: rolesFieldsetRef.current,
      };
      const firstField = FIELD_ORDER.find((field) => Boolean(errors[field]));
      const target = firstField ? controls[firstField] : null;
      if (target && !(target instanceof HTMLSelectElement && target.disabled)) {
        target.focus();
      } else if (firstField) {
        pendingFocusSummaryRef.current = true;
      }
      return;
    }

    setSubmitting(true);
    try {
      const created = await createSubagent(session.token, {
        name: name.trim(),
        description: description.trim(),
        system_prompt: systemPrompt.trim(),
        model,
        tools: selectedTools,
        roles: selectedRoles,
        mode,
      });
      setName("");
      setDescription("");
      setSystemPrompt("");
      setModel(defaultModelFor(catalog));
      setSelectedTools([]);
      setSelectedRoles([]);
      setMode("blocking");
      setFieldErrors({});
      setSuccess(`Created subagent "${created.name}".`);
      await onCreated();
    } catch (err) {
      setServerError(errorDetail(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="subagent-form" onSubmit={handleSubmit} noValidate>
      {serverError && (
        <div className="alert alert-error" role="alert">
          <p>
            <strong>Could not create subagent:</strong> {serverError}
          </p>
        </div>
      )}

      {orderedErrorFields.length > 0 && (
        <div
          key={validationAttempt}
          ref={errorSummaryRef}
          className="alert alert-error form-error-summary"
          role="alert"
          tabIndex={-1}
        >
          <p>
            Please fix the highlighted {orderedErrorFields.length === 1 ? "field" : "fields"}:{" "}
            {orderedErrorFields.map((field) => FIELD_LABELS[field]).join(", ")}.
          </p>
        </div>
      )}

      {success && (
        <div className="alert alert-success" role="status">
          <p>{success}</p>
        </div>
      )}

      <div className="form-grid">
        <div className="field">
          <label className="field-label" htmlFor="sub-agent-name">
            Name
          </label>
          <input
            ref={nameRef}
            id="sub-agent-name"
            type="text"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              clearFeedback("name");
            }}
            placeholder="hr-assistant"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={
              fieldErrors.name ? "sub-name-help sub-name-error" : "sub-name-help"
            }
          />
          <p id="sub-name-help" className="field-hint">
            Lowercase letters, digits, or hyphens; starts with a letter. 2–41 characters.
          </p>
          {fieldErrors.name && (
            <p id="sub-name-error" className="field-error">
              {fieldErrors.name}
            </p>
          )}
        </div>

        <div className="field">
          <label className="field-label" htmlFor="sub-agent-model">
            Model
          </label>
          <select
            ref={modelRef}
            id="sub-agent-model"
            value={model}
            onChange={(event) => {
              setModel(event.target.value);
              clearFeedback("model");
            }}
            disabled={catalog.models.length === 0}
            aria-invalid={Boolean(fieldErrors.model)}
            aria-describedby={fieldErrors.model ? "sub-model-error" : undefined}
          >
            {catalog.models.length === 0 ? (
              <option value="">No models in catalog</option>
            ) : (
              catalog.models.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))
            )}
          </select>
          {fieldErrors.model && (
            <p id="sub-model-error" className="field-error">
              {fieldErrors.model}
            </p>
          )}
        </div>

        <div className="field field-wide">
          <label className="field-label" htmlFor="sub-agent-description">
            Description
          </label>
          <input
            ref={descriptionRef}
            id="sub-agent-description"
            type="text"
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              clearFeedback("description");
            }}
            placeholder="What this subagent is for"
            aria-invalid={Boolean(fieldErrors.description)}
            aria-describedby={fieldErrors.description ? "sub-description-error" : undefined}
          />
          {fieldErrors.description && (
            <p id="sub-description-error" className="field-error">
              {fieldErrors.description}
            </p>
          )}
        </div>

        <div className="field field-wide">
          <label className="field-label" htmlFor="sub-agent-prompt">
            System prompt
          </label>
          <textarea
            ref={promptRef}
            id="sub-agent-prompt"
            rows={5}
            value={systemPrompt}
            onChange={(event) => {
              setSystemPrompt(event.target.value);
              clearFeedback("systemPrompt");
            }}
            placeholder="Instructions the subagent follows"
            aria-invalid={Boolean(fieldErrors.systemPrompt)}
            aria-describedby={fieldErrors.systemPrompt ? "sub-prompt-error" : undefined}
          />
          {fieldErrors.systemPrompt && (
            <p id="sub-prompt-error" className="field-error">
              {fieldErrors.systemPrompt}
            </p>
          )}
        </div>

        <fieldset
          ref={toolsFieldsetRef}
          className="field field-wide"
          tabIndex={-1}
          aria-invalid={Boolean(fieldErrors.tools)}
          aria-describedby={fieldErrors.tools ? "sub-tools-error" : undefined}
        >
          <legend>Tools</legend>
          <p className="field-hint">
            Pick tools from the fixed catalog. A tool with a required role is disabled when your
            account lacks that role.
          </p>
          {catalog.tools.length === 0 ? (
            <p className="muted small">The catalog has no tools.</p>
          ) : (
            <div className="check-grid">
              {catalog.tools.map((tool) => {
                const allowed =
                  tool.required_role === null || userRoleSet.has(tool.required_role);
                const checked = selectedTools.includes(tool.name);
                const reasonId = `sub-tool-reason-${tool.name}`;
                return (
                  <label key={tool.name} className={`check-item${allowed ? "" : " disabled"}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!allowed}
                      onChange={() => handleToggleTool(tool.name)}
                      aria-describedby={allowed ? undefined : reasonId}
                    />
                    <span className="check-text">
                      <span className="check-title-row">
                        <span className="check-title">{tool.name}</span>
                        {tool.required_role && (
                          <span className="badge badge-role">role: {tool.required_role}</span>
                        )}
                      </span>
                      {tool.description && (
                        <span className="check-desc">{tool.description}</span>
                      )}
                      {!allowed && (
                        <span id={reasonId} className="check-reason">
                          Disabled: requires role "{tool.required_role}", which you do not have.
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          {fieldErrors.tools && (
            <p id="sub-tools-error" className="field-error">
              {fieldErrors.tools}
            </p>
          )}
        </fieldset>

        <fieldset
          ref={rolesFieldsetRef}
          className="field"
          tabIndex={-1}
          aria-invalid={Boolean(fieldErrors.roles)}
          aria-describedby={
            fieldErrors.roles ? "sub-roles-hint sub-roles-error" : "sub-roles-hint"
          }
        >
          <legend>Share with roles</legend>
          {userRoles.length === 0 ? (
            <p className="muted small">You have no roles. The subagent will be private.</p>
          ) : (
            <div className="check-grid check-grid-single">
              {userRoles.map((role) => {
                const disabled =
                  shareBlockedMulti || (restrictedOnly !== null && role !== restrictedOnly);
                const checked = selectedRoles.includes(role);
                return (
                  <label key={role} className={`check-item${disabled ? " disabled" : ""}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => handleToggleRole(role)}
                      aria-describedby={disabled ? "sub-roles-hint" : undefined}
                    />
                    <span className="check-text">
                      <span className="check-title">{role}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          <p id="sub-roles-hint" className="field-hint">
            {shareBlockedMulti
              ? `Selected tools require different roles (${restrictedRoles.join(
                  ", ",
                )}); sharing is disabled and the subagent will be private.`
              : restrictedOnly
                ? `A selected tool requires role "${restrictedOnly}", so this subagent can only be shared with "${restrictedOnly}" (or kept private).`
                : selectedRoles.length === 0
                  ? "None selected = private (only you can use it)."
                  : `Shared with: ${selectedRoles.join(", ")}.`}
          </p>
          {fieldErrors.roles && (
            <p id="sub-roles-error" className="field-error">
              {fieldErrors.roles}
            </p>
          )}
        </fieldset>

        <fieldset className="field">
          <legend>Mode</legend>
          <div className="radio-group">
            <label className={`radio-item${mode === "blocking" ? " selected" : ""}`}>
              <input
                type="radio"
                name="sub-agent-mode"
                value="blocking"
                checked={mode === "blocking"}
                onChange={() => {
                  setMode("blocking");
                  clearFeedback();
                }}
              />
              <span>
                <strong>blocking</strong> — Runs inside the deep agent's turn; the deep agent
                waits for the result.
              </span>
            </label>
            <label className={`radio-item${mode === "async" ? " selected" : ""}`}>
              <input
                type="radio"
                name="sub-agent-mode"
                value="async"
                checked={mode === "async"}
                onChange={() => {
                  setMode("async");
                  clearFeedback();
                }}
              />
              <span>
                <strong>async</strong> — Runs in the background on the Agent Server; the deep
                agent gets a task id and checks back later.
              </span>
            </label>
          </div>
        </fieldset>
      </div>

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? "Creating…" : "Create subagent"}
        </button>
      </div>
    </form>
  );
}
