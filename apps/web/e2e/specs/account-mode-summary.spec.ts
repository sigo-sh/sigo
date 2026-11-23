import type { Page } from "@playwright/test";
import { privateKeyToAccount } from "viem/accounts";

import { E2E_DEV_PK } from "../devIdentity";
import { expect, test } from "../fixtures/test";
import type { HlMockHandle } from "../mocks/hlMock";
import { load } from "../mocks/recordings";

const wait = (milliseconds: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });

/**
 * 场景：Account Mode Summary 从未知态进入 Unified，接收 HTTP/WS partial，再重解析为 Portfolio Margin。
 * 前置：确定性 provider 延迟 userAbstraction/spot，覆盖 all-DEX WS；后续模式响应改为 PM。
 * 动作：打开桌面 Trade、在同一挂载树 invalidate 真实 query，再切窄屏 drawer 并点出入金。
 * 断言：未知态不猜模式/零值；真实 provider 解码 partial、动画重播与原子模式切换；响应式流程可达。
 * 安全/清理：全程密闭网 mock，无真实资金写入；只打开 dialog，关闭后无需金融状态清理。
 */
let modeRequestCount = 0;
let spotTotal = "123.45";
let releaseInitialSpot: (() => void) | undefined;
let initialSpotReady = Promise.resolve();
const recordedPerps = load<Record<string, unknown>>("info-clearinghouseState.json");
if (recordedPerps === undefined) throw new Error("账户摘要 E2E 缺 clearinghouseState 录制");
const e2eWallet = privateKeyToAccount(E2E_DEV_PK).address.toLowerCase();

async function readSpotState() {
  await initialSpotReady;
  return {
    balances: [{ coin: "USDC", token: 0, total: spotTotal, hold: "0", entryNtl: "0" }],
    tokenToAvailableAfterMaintenance: [[0, spotTotal]],
  };
}

test.use({
  hlMock: {
    info: {
      userAbstraction: async () => {
        modeRequestCount += 1;
        if (modeRequestCount === 1) await wait(700);
        return modeRequestCount === 1 ? "unifiedAccount" : "portfolioMargin";
      },
      spotClearinghouseState: readSpotState,
    },
    ws: {
      allDexsClearinghouseState: {
        channel: "allDexsClearinghouseState",
        data: {
          user: e2eWallet,
          clearinghouseStates: [
            [
              "",
              {
                ...recordedPerps,
                crossMaintenanceMarginUsed: "0.777",
              },
            ],
          ],
        },
      },
    },
  },
});

async function invalidateAppQuery(page: Page, queryKey: ReadonlyArray<string>): Promise<void> {
  await page.evaluate(
    async ({ modulePath, key }) => {
      const appModule = (await import(/* @vite-ignore */ modulePath)) as {
        queryClient: {
          invalidateQueries(filters: { queryKey: ReadonlyArray<string> }): Promise<void>;
        };
      };
      void appModule.queryClient.invalidateQueries({ queryKey: key });
    },
    { modulePath: "/src/boot/queryClient.ts", key: queryKey },
  );
}

/**
 * 推一帧权威 spot 余额（SIGLA-699 起余额帧走 feed store，不再有可 invalidate 的 query key）。
 *
 * 用 WS `spotState` 而非 HTTP：feed 里 WS 一旦活着就**故意**不再采用 HTTP（防在途旧响应倒退）
 * ——用例照生产的那条路推，才是在验真实行为。
 */
async function pushSpotBalance(handle: HlMockHandle, total: string): Promise<void> {
  await expect.poll(() => handle.wsSubscriberCount("spotState")).toBeGreaterThan(0);
  handle.emitWs("spotState", {
    channel: "spotState",
    data: {
      user: e2eWallet,
      spotState: {
        balances: [{ coin: "USDC", token: 0, total, hold: "0", entryNtl: "0" }],
      },
    },
  });
}

async function expectFundingActionsInsidePanel(page: Page): Promise<void> {
  const panel = page.getByTestId("trade-account-panel");
  const actions = panel.getByTestId("trade-account-actions");
  await expect(actions).toBeVisible();
  // 操作区与账户摘要同属面板，桌面与窄屏复用同一组出入金入口。
  await expect(panel.getByTestId("trade-account-summary")).toBeVisible();
  await expect(actions.getByRole("button", { name: "Deposit" })).toHaveAttribute(
    "data-variant",
    "secondary",
  );
  await expect(actions.getByRole("button", { name: "Withdraw" })).toHaveAttribute(
    "data-variant",
    "secondary",
  );
}

test("账户模式与部分数据原子到达，响应式操作区仍进入既有流程", async ({ page, hlMockHandle }) => {
  // 出入金入口会读取 CCTP 报价；沿用资金场景的确定性响应，保持密闭网。
  await page.route(/iris-api(-sandbox)?\.circle\.com/, (route) =>
    route.fulfill({
      json: [{ finalityThreshold: 1000, minimumFee: 0, forwardFee: { high: 200000 } }],
    }),
  );
  await page.route(/rpc\.hyperliquid-testnet\.xyz\/evm/, (route) =>
    route.fulfill({ json: { jsonrpc: "2.0", id: 1, result: `0x${"0".repeat(64)}` } }),
  );
  modeRequestCount = 0;
  spotTotal = "123.45";
  initialSpotReady = new Promise<void>((resolve) => {
    releaseInitialSpot = resolve;
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/en-US/trade/BTC");

  const summary = page.getByTestId("trade-account-summary");
  await expect(page.getByTestId("account-summary-loading")).toBeVisible();
  await expect(summary).not.toContainText("Unified Account Ratio");
  await expect(summary).not.toContainText("$0.00");

  // 模式标题已不单列（面板标题条「Account」），以首行 label 判模式
  await expect(summary).toContainText("Unified Account Ratio");
  await expect(page.getByTestId("account-summary-portfolio-value")).toHaveText("--");
  releaseInitialSpot?.();
  await expect(page.getByTestId("account-summary-portfolio-value")).toHaveText("$123.45");
  await expect(
    summary
      .getByTestId("trade-account-summary-row")
      .filter({ hasText: "Perps Maintenance Margin" }),
  ).toContainText("$0.78");

  const animatedPortfolioValue = page
    .getByTestId("account-summary-portfolio-value")
    .locator("span");
  spotTotal = "130";
  await pushSpotBalance(hlMockHandle, spotTotal);
  await expect(animatedPortfolioValue).toHaveText("$130.00");
  await expect
    .poll(async () => {
      const currentTime = await animatedPortfolioValue.evaluate(
        (element) => element.getAnimations()[0]?.currentTime ?? 0,
      );
      return Number(currentTime);
    })
    .toBeGreaterThan(200);
  const firstAnimation = await animatedPortfolioValue.evaluate((element) => {
    const animation = element.getAnimations()[0];
    return { currentTime: animation?.currentTime ?? 0, startTime: animation?.startTime ?? 0 };
  });

  spotTotal = "140";
  await pushSpotBalance(hlMockHandle, spotTotal);
  await expect(animatedPortfolioValue).toHaveText("$140.00");
  await expect
    .poll(async () => {
      const startTime = await animatedPortfolioValue.evaluate(
        (element) => element.getAnimations()[0]?.startTime ?? 0,
      );
      return Number(startTime);
    })
    .toBeGreaterThan(Number(firstAnimation.startTime));
  const replayedAnimation = await animatedPortfolioValue.evaluate((element) => {
    const animation = element.getAnimations()[0];
    return { currentTime: animation?.currentTime ?? 0, startTime: animation?.startTime ?? 0 };
  });
  expect(Number(replayedAnimation.currentTime)).toBeLessThan(Number(firstAnimation.currentTime));

  await summary.evaluate((element) =>
    element.setAttribute("data-runtime-switch-probe", "same-node"),
  );
  await invalidateAppQuery(page, ["account", "abstraction"]);
  await expect(summary).toContainText("Portfolio Margin Ratio");
  await expect(summary).not.toContainText("Unified Account Ratio");
  await expect(summary).toHaveAttribute("data-runtime-switch-probe", "same-node");
  expect(modeRequestCount).toBeGreaterThanOrEqual(2);

  await expectFundingActionsInsidePanel(page);

  await page.getByTestId("trade-account-deposit").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("mobile-open-buy").click();
  await expect(page.getByTestId("trade-account-panel")).toBeVisible();
  await expectFundingActionsInsidePanel(page);

  await page.getByTestId("trade-account-withdraw").click();
  await expect(page.getByRole("dialog").last()).toBeVisible();
});
