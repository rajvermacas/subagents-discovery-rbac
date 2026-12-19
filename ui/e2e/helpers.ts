import { expect, type Locator, type Page } from "@playwright/test";

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function uniqueName(prefix: string): string {
  const stamp = Date.now().toString(36);
  const random = Math.floor(Math.random() * 1_000_000).toString(36);
  return `${prefix}-${stamp}-${random}`;
}

export async function login(page: Page, name: "Alice" | "Bob" | "Xavier"): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: new RegExp(`^Sign in as ${name}\\b`, "i") }).click();
  await expect(page.getByRole("banner")).toContainText(name);
}

export async function ensureLoggedOut(page: Page): Promise<void> {
  const logout = page.getByRole("banner").getByRole("button", { name: "Log out" });
  if ((await logout.count()) > 0) {
    await logout.click();
  }
  await expect(page.getByRole("heading", { name: "Subagent RBAC" })).toBeVisible();
}

export async function goToSubagents(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("button", { name: "Subagents" })
    .click();
  await expect(page.getByRole("heading", { name: "Create subagent" })).toBeVisible();
}

export async function goToChat(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("button", { name: "Chat" })
    .click();
}

export async function waitSubagentsLoaded(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Create subagent" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Name" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh" })).toBeEnabled();
  await expect(page.getByText("Loading subagents…")).toHaveCount(0);
}

interface CreateSubagentValues {
  name: string;
  description: string;
  systemPrompt: string;
  tools?: string[];
  shareRoles?: string[];
  mode?: "blocking" | "async";
}

export async function createSubagent(
  page: Page,
  values: CreateSubagentValues,
): Promise<Locator> {
  await page.getByRole("textbox", { name: "Name" }).fill(values.name);
  await page.getByRole("textbox", { name: "Description" }).fill(values.description);
  await page.getByRole("textbox", { name: "System prompt" }).fill(values.systemPrompt);

  const model = page.getByRole("combobox", { name: "Model" });
  await expect(model).toHaveValue("muse-ember-1.1");

  for (const tool of values.tools ?? []) {
    await page
      .getByRole("checkbox", { name: new RegExp(`^${escapeRegExp(tool)}\\b`) })
      .check();
  }

  for (const role of values.shareRoles ?? []) {
    await page.getByRole("checkbox", { name: role, exact: true }).check();
  }

  const mode = values.mode ?? "blocking";
  const modeRadio = page.getByRole("radio", { name: new RegExp(`^${mode}\\b`) });
  if (!(await modeRadio.isChecked())) {
    await modeRadio.check();
  }

  await page.getByRole("button", { name: "Create subagent" }).click();

  const row = page.getByRole("row", { name: new RegExp(escapeRegExp(values.name)) });
  await expect(row).toBeVisible();
  return row;
}

export async function deleteSubagent(page: Page, name: string): Promise<void> {
  const row = page.getByRole("row", { name: new RegExp(escapeRegExp(name)) });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: `Delete subagent ${name}` }).click();
  await row.getByRole("button", { name: "Confirm delete" }).click();
  await expect(page.getByRole("row", { name: new RegExp(escapeRegExp(name)) })).toHaveCount(0);
}
