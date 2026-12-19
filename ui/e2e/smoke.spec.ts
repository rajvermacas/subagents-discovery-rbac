import { expect, test } from "@playwright/test";
import {
  createSubagent,
  deleteSubagent,
  ensureLoggedOut,
  escapeRegExp,
  goToChat,
  goToSubagents,
  login,
  uniqueName,
  waitSubagentsLoaded,
} from "./helpers";

test("alice logs in and the header shows her name and hr role", async ({ page }) => {
  await login(page, "Alice");
  const header = page.getByRole("banner");
  await expect(header).toContainText("Alice");
  await expect(header.getByText("hr", { exact: true })).toBeVisible();
});

test("alice creates a private blocking subagent, sees the mine badge, and deletes it", async ({
  page,
}) => {
  const name = uniqueName("e2e");
  await login(page, "Alice");
  await goToSubagents(page);
  await waitSubagentsLoaded(page);

  const row = await createSubagent(page, {
    name,
    description: "E2E private blocking subagent",
    systemPrompt: "Be brief.",
    tools: ["calculator"],
    mode: "blocking",
  });

  await expect(row.getByText("mine", { exact: true })).toBeVisible();
  await expect(row).toContainText("blocking");
  await expect(row).toContainText("calculator");
  await expect(row).toContainText("Private");

  await deleteSubagent(page, name);
});

test("finance_ledger_query is disabled for alice and shows the reason", async ({ page }) => {
  await login(page, "Alice");
  await goToSubagents(page);
  await waitSubagentsLoaded(page);

  const tool = page.getByRole("checkbox", { name: /finance_ledger_query/i });
  await expect(tool).toBeVisible();
  await expect(tool).toBeDisabled();
  await expect(page.getByText(/Disabled: requires role "finance"/i)).toBeVisible();
});

test("a 401 response clears the stored session and returns to the login screen", async ({
  page,
}) => {
  await login(page, "Alice");
  await page.evaluate(() => {
    const key = "subagent-rbac-session";
    const raw = window.sessionStorage.getItem(key);
    if (!raw) throw new Error("Expected a stored session");
    const session = JSON.parse(raw) as { token: string; user: unknown };
    session.token = "invalid.token.value";
    window.sessionStorage.setItem(key, JSON.stringify(session));
  });

  await page.reload();

  await expect(page.getByRole("button", { name: /^Sign in as Alice\b/i })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.sessionStorage.getItem("subagent-rbac-session")))
    .toBeNull();
});

test("subagent validation error summary scrolls into view and focuses the invalid field", async ({
  page,
}) => {
  await login(page, "Alice");
  await goToSubagents(page);
  await waitSubagentsLoaded(page);

  const name = page.getByRole("textbox", { name: "Name" });
  await name.fill("Bad Name");
  await page.getByRole("textbox", { name: "Description" }).fill("Invalid name test");
  await page.getByRole("textbox", { name: "System prompt" }).fill("Be brief.");

  const submit = page.getByRole("button", { name: "Create subagent" });
  await submit.scrollIntoViewIfNeeded();
  await submit.click();

  const summary = page
    .getByRole("alert")
    .filter({ hasText: "Please fix the highlighted" });
  await expect(summary).toBeVisible();
  await expect(summary).toBeInViewport();
  await expect(name).toBeFocused();
});

test("xavier does not see alice's hr-shared subagent", async ({ page }) => {
  const name = uniqueName("e2e-hr");
  await login(page, "Alice");
  await goToSubagents(page);
  await waitSubagentsLoaded(page);

  await createSubagent(page, {
    name,
    description: "E2E subagent shared with hr",
    systemPrompt: "Be brief.",
    shareRoles: ["hr"],
    mode: "blocking",
  });

  try {
    await ensureLoggedOut(page);
    await login(page, "Xavier");
    await goToSubagents(page);
    await waitSubagentsLoaded(page);

    await expect(page.getByRole("row", { name: new RegExp(escapeRegExp(name)) })).toHaveCount(0);
    await expect(page.getByText(name)).toHaveCount(0);
  } finally {
    await ensureLoggedOut(page);
    await login(page, "Alice");
    await goToSubagents(page);
    await waitSubagentsLoaded(page);
    const row = page.getByRole("row", { name: new RegExp(escapeRegExp(name)) });
    if ((await row.count()) > 0) {
      await deleteSubagent(page, name);
    }
  }
});

test("chat with a new calculator subagent answers 84", async ({ page }) => {
  test.setTimeout(180_000);
  const name = uniqueName("e2e-chat");

  await login(page, "Alice");
  await goToSubagents(page);
  await waitSubagentsLoaded(page);

  await createSubagent(page, {
    name,
    description: "E2E arithmetic helper",
    systemPrompt:
      "You are a concise arithmetic helper. Use the calculator tool for arithmetic and state the result clearly.",
    tools: ["calculator"],
    mode: "blocking",
  });

  try {
    await goToChat(page);
    await page
      .getByRole("complementary", { name: "Chat threads" })
      .getByRole("button", { name: "New chat" })
      .click();

    await expect(page.getByRole("heading", { name: "New chat" })).toBeVisible();
    await page.getByRole("button", { name: new RegExp(escapeRegExp(name)) }).click();
    await expect(page.getByRole("heading", { name: new RegExp(escapeRegExp(name)) })).toBeVisible();

    await page.getByRole("textbox", { name: "Message" }).fill("What is 12*7?");
    await page.getByRole("button", { name: "Send" }).click();

    const reply = page.getByRole("listitem", { name: `${name} message` });
    await expect(reply).toContainText("84", { timeout: 120_000 });
    await expect(page.getByRole("textbox", { name: "Message" })).toBeEnabled({
      timeout: 120_000,
    });
    await expect(reply).toContainText("84");
    await expect(
      page
        .getByRole("complementary", { name: "Chat threads" })
        .getByRole("button", {
          name: new RegExp(`What is 12\\*7\\?.*${escapeRegExp(name)}`),
        }),
    ).toBeVisible();
  } finally {
    await ensureLoggedOut(page);
    await login(page, "Alice");
    await goToSubagents(page);
    await waitSubagentsLoaded(page);
    const row = page.getByRole("row", { name: new RegExp(escapeRegExp(name)) });
    if ((await row.count()) > 0) {
      await deleteSubagent(page, name);
    }
  }
});
