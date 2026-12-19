import { expect, test, type Locator, type Page } from "@playwright/test";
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

async function sendToDeepAgent(page: Page, text: string): Promise<Locator> {
  const replies = page.getByRole("listitem", { name: "Deep agent message" });
  const before = await replies.count();
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(replies).toHaveCount(before + 1, { timeout: 15_000 });
  await expect(page.getByRole("textbox", { name: "Message" })).toBeEnabled({
    timeout: 180_000,
  });
  return replies.nth(before);
}

test("alice runs an async subagent from the deep agent and checks the task result", async ({
  page,
}) => {
  test.setTimeout(840_000);
  const name = uniqueName("e2e-async");

  await login(page, "Alice");
  await goToSubagents(page);
  await waitSubagentsLoaded(page);

  await createSubagent(page, {
    name,
    description: "E2E async HR leave policy researcher",
    systemPrompt:
      "Use hr_policy_lookup to answer questions about HR policy. Answer briefly with the number of days.",
    tools: ["hr_policy_lookup"],
    mode: "async",
  });

  try {
    await goToChat(page);
    await page
      .getByRole("complementary", { name: "Chat threads" })
      .getByRole("button", { name: "New chat" })
      .click();
    await expect(page.getByRole("heading", { name: "New chat" })).toBeVisible();
    await page.getByRole("button", { name: /^Deep agent Orchestrator/ }).click();
    await expect(page.getByRole("heading", { name: "Deep agent" })).toBeVisible();

    const startReply = await sendToDeepAgent(
      page,
      `Start ${name} (async subagent) on: how many annual leave days do employees get? Use start_async_task and return the task id without waiting for it.`,
    );
    await expect(
      startReply.getByText("start_async_task", { exact: true }),
    ).toBeVisible();

    const checkMessage = `Check the async task result now using check_async_task and tell me how many annual leave days employees get.`;
    let lastCheckReply: Locator | null = null;
    let satisfied = false;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      if (attempt > 1) await page.waitForTimeout(10_000);
      const reply = await sendToDeepAgent(page, checkMessage);
      lastCheckReply = reply;
      const hasCheckCard =
        (await reply.getByText("check_async_task", { exact: true }).count()) > 0;
      const visibleText = await reply.innerText();
      if (hasCheckCard && /\b25\b/.test(visibleText)) {
        satisfied = true;
        break;
      }
    }

    expect(satisfied, "check attempts should produce check_async_task and 25").toBe(true);
    expect(lastCheckReply).not.toBeNull();
    await expect(
      lastCheckReply!.getByText("check_async_task", { exact: true }),
    ).toBeVisible();
    await expect(lastCheckReply!).toContainText(/\b25\b/);

    await page.reload();
    const threads = page.getByRole("complementary", { name: "Chat threads" });
    const threadButton = threads.getByRole("button", {
      name: new RegExp(escapeRegExp(name)),
    });
    await expect(threadButton).toBeVisible();
    await threadButton.click();
    await expect(page.getByRole("heading", { name: "Deep agent" })).toBeVisible();

    const userMessages = page.getByRole("listitem", { name: "Your message" });
    await expect(
      userMessages.filter({ hasText: "Check the async task result now" }).first(),
    ).toBeVisible();
    await expect(
      userMessages.filter({ hasText: "<task-notification>" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("listitem", { name: "System notice" }).filter({ hasText: name }).first(),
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
