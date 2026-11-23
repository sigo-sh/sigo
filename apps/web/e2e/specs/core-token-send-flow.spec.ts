import { expect, test } from "../fixtures/test";
import { expectSuccessToast } from "../helpers";

/**
 * 场景：Trade Balances 的 Send 列 → Core Token Send（HyperCore 内部转账，Spot 腿）。
 * 前置：确定性身份已登录，录制余额提供 HYPE，`preTransferCheck` 由密闭 mock 给三档返回值。
 * 动作：不收费路径直接提交；收费路径先过确认框（必勾确认项）再提交。
 * 断言：/exchange action 精确为 sendAsset 且 dex / token / amount / fromSubAccount 逐字正确；
 *       不收费且目的地已有交易记录时不出现任何确认框。
 * 安全/清理：HL /exchange 完全由密闭网 mock 接管，本地真签但不打真 HL，无资产移动。
 */
const DESTINATION = "0x00000000000000000000000000000000000000ff";
const HYPE_TOKEN = "HYPE:0x7317beb7cceed72ef0b346074cc8e7ab";
const USDC_TOKEN = "USDC:0xeb62eee3685fc4c43992febcd9e75443";

function sendAssetRequest(page: import("@playwright/test").Page) {
  return page.waitForRequest((request) => {
    if (!request.url().endsWith("/exchange")) return false;
    const body = request.postDataJSON() as { action?: { type?: string } };
    return body.action?.type === "sendAsset";
  });
}

async function openSendDialog(page: import("@playwright/test").Page) {
  await page.goto("/en-US/trade/PURR/USDC");
  await page.getByTestId("tab-balances").click();
  await expect(page.getByRole("columnheader", { name: "Send", exact: true })).toBeVisible();
  await page.getByTestId("core-token-send-action-1105").click();
  await expect(page.getByTestId("core-token-send-dialog")).toBeVisible();
  await page.getByTestId("core-token-send-destination").fill(DESTINATION);
  await page.getByTestId("core-token-send-amount").fill("0.01");
}

test.describe("Core Token Send — 不收费且目的地已有交易记录", () => {
  test("一步完成：不弹确认框，sendAsset payload 逐字正确", async ({ page }) => {
    await openSendDialog(page);

    const exchangeRequest = sendAssetRequest(page);
    await page.getByTestId("core-token-send-submit").click();

    const body = (await exchangeRequest).postDataJSON() as { action: Record<string, unknown> };
    // 顺序要紧：先等 wire 真的发出，再断言全程没有出现过确认框（否则可能只是还没渲染）。
    await expect(page.getByTestId("core-token-send-confirm-dialog")).toHaveCount(0);
    expect(body.action).toMatchObject({
      type: "sendAsset",
      destination: DESTINATION,
      sourceDex: "spot",
      destinationDex: "spot",
      token: HYPE_TOKEN,
      amount: "0.01",
      fromSubAccount: "",
    });
    await expectSuccessToast(page);
  });

  /**
   * 币种下拉必须在真浏览器里点得动。它是 Radix Portal 内容，默认挂 document.body 上会被
   * dialog overlay 压住（内容 z-50 / overlay z-59）——**jsdom 无层叠，RTL 那层永远绿**，
   * 这条只能由真浏览器兜。断言一路走到 wire：换币后 `token` 必须是新币的。
   */
  test("换币种：下拉可点，且换过的币逐字上 wire", async ({ page }) => {
    await openSendDialog(page);
    await expect(page.getByTestId("core-token-send-coin")).toHaveText("HYPE");

    await page.getByTestId("core-token-send-coin").click();
    await page.getByTestId("core-token-send-coin-0").click();

    await expect(page.getByTestId("core-token-send-coin")).toHaveText("USDC");
    // 换币作废上一个币按上一个精度量化出来的金额，输入框必须是空的。
    await expect(page.getByTestId("core-token-send-amount")).toHaveValue("");
    await page.getByTestId("core-token-send-amount").fill("0.01");

    const exchangeRequest = sendAssetRequest(page);
    await page.getByTestId("core-token-send-submit").click();

    const body = (await exchangeRequest).postDataJSON() as { action: Record<string, unknown> };
    expect(body.action).toMatchObject({
      type: "sendAsset",
      destination: DESTINATION,
      sourceDex: "spot",
      destinationDex: "spot",
      token: USDC_TOKEN,
      amount: "0.01",
      fromSubAccount: "",
    });
  });
});

test.describe("Core Token Send — 收费路径", () => {
  test.use({
    hlMock: {
      info: {
        preTransferCheck: {
          fee: "1.0",
          isSanctioned: false,
          userExists: false,
          userHasSentTx: false,
        },
      },
    },
  });

  test("先要显式确认：展示接口返回的费用，勾选后才发出 sendAsset", async ({ page }) => {
    await openSendDialog(page);
    await page.getByTestId("core-token-send-submit").click();

    const confirmDialog = page.getByTestId("core-token-send-confirm-dialog");
    await expect(confirmDialog).toBeVisible();
    await expect(page.getByTestId("core-token-send-confirm-fee")).toContainText("1 USDC");
    await expect(page.getByTestId("core-token-send-confirm-new")).toBeVisible();

    const confirmSubmit = page.getByTestId("core-token-send-confirm-submit");
    await expect(confirmSubmit).toBeDisabled();
    await page.getByTestId("core-token-send-confirm-acknowledge").click();
    await expect(confirmSubmit).toBeEnabled();

    const exchangeRequest = sendAssetRequest(page);
    await confirmSubmit.click();

    const body = (await exchangeRequest).postDataJSON() as { action: Record<string, unknown> };
    expect(body.action).toMatchObject({
      type: "sendAsset",
      destination: DESTINATION,
      sourceDex: "spot",
      destinationDex: "spot",
      token: HYPE_TOKEN,
      amount: "0.01",
      fromSubAccount: "",
    });
  });
});
