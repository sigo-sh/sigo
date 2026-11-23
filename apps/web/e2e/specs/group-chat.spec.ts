import type { Browser, Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";
import { installAcrossBridgeMock } from "../mocks/acrossBridgeMock";
import { installArbitrumRpcMock } from "../mocks/arbitrumRpcMock";
import { installAssetBrandingMock } from "../mocks/assetBrandingMock";
import {
  createGroupServer,
  installGroupChatMock,
  type MockGroupUser,
} from "../mocks/groupChatMock";
import { installHlMock } from "../mocks/hlMock";
import { installHyperEvmBalanceMock } from "../mocks/hyperEvmBalanceMock";
import { installHyperUnitMock } from "../mocks/hyperUnitMock";
import { installNetworkGuard } from "../mocks/networkGuard";
import { installSpotMarketCapsMock } from "../mocks/spotMarketCapsMock";

/**
 * 群聊曳光弹（SIGLA-2289）：A 在侧栏建公开群 → B 在另一个浏览器会话打开群链接、加入 → A 发消息 → B 实时收到，
 * B 回一句 A 也收到。两个会话共用一份内存群服务器（`groupChatMock`），各自以自己的 users 身份访问；
 * 服务端真实行为（群 DO 定序 / 分片广播 / 补拉）由 apps/server 的 `group.integration.test.ts` 在真 workerd 里断言。
 */

const ALICE: MockGroupUser = {
  userId: "e2e-alice",
  username: "alice",
  token: "a".repeat(43),
  badge: "official",
};
const BOB: MockGroupUser = { userId: "e2e-bob", username: "bob", token: "c".repeat(43) };

/** 第二个会话没有 fixture 的自动 mock：照确定性层同一顺序手动装（密闭网先装）。 */
async function deterministicPage(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const guard = await installNetworkGuard(page, { appUrl: baseURL });
  await installAcrossBridgeMock(page);
  await installHyperUnitMock(page);
  await installArbitrumRpcMock(page);
  await installHyperEvmBalanceMock(page);
  await installAssetBrandingMock(page);
  await installSpotMarketCapsMock(page);
  await installHlMock(page);
  return { context, page, guard };
}

async function sendMessage(page: Page, text: string) {
  const input = page.getByRole("textbox").last();
  await input.fill(text);
  await input.press("Enter");
}

test("建群 → 另一会话打开群链接加入 → 发消息 → 对方实时收到", async ({
  page,
  browser,
  baseURL,
}) => {
  expect(baseURL, "确定性 E2E 缺少 baseURL").toBeTruthy();
  const appUrl = String(baseURL);
  const server = createGroupServer();
  await installGroupChatMock(page, server, ALICE);

  // A：侧栏「New group」建群，进群页。
  await page.goto("/en-US/bot");
  await page.getByTestId("sidebar-toggle").click();
  await page.getByTestId("sidebar-new-group").click();
  await page.getByTestId("new-group-name").fill("BTC desk");
  await page.getByTestId("new-group-create").click();
  await expect(page).toHaveURL(/\/en-US\/groups\/grp_[0-9A-Z]{26}$/);
  await expect(page.getByTestId("group-title")).toHaveText("BTC desk");
  const groupUrl = new URL(page.url()).pathname;

  // B：另一个浏览器会话打开群链接，作为访客看到「Join」，加入后出现输入栏。
  const other = await deterministicPage(browser, appUrl);
  try {
    await installGroupChatMock(other.page, server, BOB);
    await other.page.goto(groupUrl);
    await expect(other.page.getByTestId("group-title")).toHaveText("BTC desk");
    await other.page.getByTestId("group-join").click();
    await expect(other.page.getByTestId("group-join")).toHaveCount(0);
    await expect(other.page.getByTestId("group-members")).toHaveText("2 members");
    // 在线数随 hello 下发（A、B 各一条连接）。
    await expect(other.page.getByTestId("group-online")).toHaveText("2 online");

    // A 发 → B 实时收到（带发送者名字）。
    await sendMessage(page, "gm from alice");
    const received = other.page.getByTestId("group-thread").getByText("gm from alice");
    await expect(received).toBeVisible();
    await expect(other.page.getByTestId("group-message-sender").first()).toHaveText("@alice");
    await expect(other.page.getByTestId("group-official-badge").first()).toBeVisible();

    // B 回 → A 实时收到。
    await sendMessage(other.page, "gm back");
    await expect(page.getByTestId("group-thread").getByText("gm back")).toBeVisible();
    expect(
      server.groups
        .values()
        .next()
        .value?.messages.map((m) => m.body),
    ).toEqual(["gm from alice", "gm back"]);
    other.guard.assertNoEscapes();
  } finally {
    await other.context.close();
  }
});
