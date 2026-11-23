/**
 * SIGLA-1952（ADR-0239 §9）：未登录可浏览 Bot 首页与模板示例对话（不发任何 bot 请求）；点发送才弹扫码登录，
 * 取消登录草稿留在输入框，登录成功后草稿自动发出并进入该 bot 线程。
 * 访客前提由 public-users config 保证（DEV_AUTO_AUTH=0）；登录走真实扫码弹窗 + users controller，只替外部 HTTP/WS。
 */
import { expect, test } from "../fixtures/test";
import { installBotThreadMock, mockMessages, type MockBot } from "../mocks/botThreadMock";
import { installStrategyMock } from "../mocks/strategyMock";
import { installProfileUserMock } from "../users/profileUserMock";

const DRAFT = "What moved overnight?";

// 登录后进线程会读该 bot 的策略脚本（`/scripts?botId=`），不认领就被 networkGuard 判出网。
test.beforeEach(async ({ page }) => {
  await installStrategyMock(page);
});

test("访客看示例不触网；取消登录草稿保留；登录后建 bot 并自动发出草稿", async ({ page }) => {
  const users = await installProfileUserMock(page);
  const bot = await installBotThreadMock(page, { bots: [], usersAuth: false });
  await page.goto("/en-US/bot");
  await expect(page.getByTestId("bot-guest")).toBeVisible();

  // 三个模板的示例对话都能看：示例正文 + 卡片
  for (const key of ["morning_brief", "risk_watch", "trade_review"]) {
    await page.getByTestId(`bot-template-preview-${key}`).click();
    const example = page.getByTestId(`bot-template-example-${key}`);
    await expect(example).toBeVisible();
    await expect(example.locator("article")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("bot-template-example")).toHaveCount(0);
  }
  expect(bot.requests).toEqual([]);

  // 取消登录：草稿留在输入框，仍未触网
  await page.getByTestId("bot-home-input").fill(DRAFT);
  await page.getByTestId("bot-home-send").click();
  await expect(page.getByTestId("pairing-qr")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("pairing-login-dialog")).toHaveCount(0);
  await expect(page.getByTestId("bot-home-input")).toHaveValue(DRAFT);
  expect(bot.requests).toEqual([]);

  // 登录成功：没有 bot ⇒ 建一个空白 bot，进它的线程并自动发出草稿
  await page.getByTestId("bot-home-send").click();
  await users.approve();
  await expect(page).toHaveURL(/\/en-US\/bot\/bot-new-0$/);
  await expect.poll(() => bot.chatFrames.length).toBe(1);
  expect(bot.chatFrames[0]).toContain(DRAFT);
  expect(bot.requests).toContain("POST /bots");
  await expect(page.getByTestId("bot-composer")).toHaveValue("");
});

test("已有 bot：登录后进默认 bot（最近聊过的）线程并自动发出一次", async ({ page }) => {
  const users = await installProfileUserMock(page);
  const existing: MockBot = {
    botId: "bot-a",
    name: "Alpha",
    messages: mockMessages("bot-a", 1, 2),
  };
  const bot = await installBotThreadMock(page, { bots: [existing], usersAuth: false });
  await page.goto("/en-US/bot");
  await page.getByTestId("bot-home-input").fill(DRAFT);
  await page.getByTestId("bot-home-input").press("Enter");
  await expect(page.getByTestId("pairing-qr")).toBeVisible();
  await users.approve();
  await expect(page).toHaveURL(/\/en-US\/bot\/bot-a$/);
  await expect.poll(() => bot.chatFrames.length).toBe(1);
  expect(bot.chatFrames[0]).toContain(DRAFT);
  expect(bot.requests).not.toContain("POST /bots");
  // 刷新不会再发一次（`?draft&send` 已从地址栏摘掉）
  await page.reload();
  await expect(page.getByTestId("bot-composer")).toHaveValue("");
  // 线程重新连上并同步完（若会补发，此刻已发出）
  await expect(page.getByTestId("bot-message-bot-a-m0002")).toBeVisible();
  expect(bot.chatFrames).toHaveLength(1);
});
