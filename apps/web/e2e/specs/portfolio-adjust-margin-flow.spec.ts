/**
 * 场景：Portfolio isolated position 增加保证金。
 * 前置：TradingReady，ETH isolated position，账户读接口在写成功后返回新保证金。
 * 动作：从 Margin 行入口 Add 0.1 USDC。
 * 断言：单次 updateIsolatedMargin payload 正确，权威 Margin 刷新为 $2.10，Remove 上限可用。
 * 安全/清理：确定性 hlMock，不访问真实网络、不产生真实金融写入。
 */
import { privateKeyToAccount } from "viem/accounts";

import { E2E_DEV_PK } from "../devIdentity";
import { expect, test } from "../fixtures/test";
import { expectSuccessToast } from "../helpers";
import { load, scenarios } from "../mocks/recordings";

interface IsolatedLeverageFixture {
  type: "isolated";
  value: number;
  rawUsd: string;
}

interface IsolatedPositionFixture {
  leverage: IsolatedLeverageFixture | { type: "cross"; value: number };
  liquidationPx: string | null;
  marginUsed: string;
}

interface ClearinghouseStateFixture {
  assetPositions: Array<{ position: IsolatedPositionFixture }>;
  withdrawable: string;
}

interface ClearinghouseWsFixture {
  readonly channel: "clearinghouseState";
  readonly data: { readonly clearinghouseState: ClearinghouseStateFixture };
}

const account = scenarios.accountWithPositions();
const info = structuredClone(account.info) as ClearinghouseStateFixture;
const updatedInfo = structuredClone(account.info) as ClearinghouseStateFixture;
const ws = structuredClone(account.ws) as ClearinghouseWsFixture;
const ethContext = load<[unknown, Array<Record<string, unknown>>]>(
  "info-metaAndAssetCtxs.json",
)?.[1][4];
if (ethContext === undefined) throw new Error("逐仓保证金 E2E 缺少 ETH 行情录制");
let accountUpdated = false;
const isolatedLeverage: IsolatedLeverageFixture = {
  type: "isolated",
  value: 20,
  rawUsd: "-14.93305",
};
info.assetPositions[0]!.position.leverage = isolatedLeverage;
info.assetPositions[0]!.position.liquidationPx = "1300";
info.assetPositions[0]!.position.marginUsed = "2";
updatedInfo.assetPositions[0]!.position.leverage = structuredClone(isolatedLeverage);
updatedInfo.assetPositions[0]!.position.liquidationPx = "1290";
updatedInfo.assetPositions[0]!.position.marginUsed = "2.1";
ws.data.clearinghouseState.assetPositions[0]!.position.leverage = structuredClone(isolatedLeverage);
ws.data.clearinghouseState.assetPositions[0]!.position.liquidationPx = "1300";
ws.data.clearinghouseState.assetPositions[0]!.position.marginUsed = "2";
// standard 账户的加保证金上限 = 该 dex 的 withdrawable（SIGLA-1311）；录像里是 0，给出可加的余量。
for (const state of [info, updatedInfo, ws.data.clearinghouseState]) state.withdrawable = "3.0";

test.use({
  hlMock: {
    info: { clearinghouseState: () => (accountUpdated ? updatedInfo : info) },
    ws: {
      clearinghouseState: ws,
      activeAssetCtx: { channel: "activeAssetCtx", data: { coin: "ETH", ctx: ethContext } },
    },
    exchange: (action) => {
      if (action.type === "updateIsolatedMargin") accountUpdated = true;
      return { status: "ok", response: { type: "default" } };
    },
  },
});

test.beforeEach(() => {
  accountUpdated = false;
});

test("Portfolio isolated Margin：确认加保证金后提交 updateIsolatedMargin", async ({
  page,
  hlMockHandle,
}) => {
  await page.goto("/en-US/portfolio");
  await expect(page.getByRole("heading", { name: "Portfolio" })).toBeVisible();
  await page.getByTestId("tab-positions").click();
  await expect(page.getByTestId("pos-margin-adjust")).toHaveCount(1);
  await page.getByTestId("pos-margin-adjust").click();

  await expect(page.getByTestId("margin-adjust-dialog")).toBeVisible();
  await page.getByTestId("margin-adjust-amount").fill("0.1");
  await expect(page.getByTestId("margin-adjust-submit")).toBeEnabled();

  const marginRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    try {
      return (
        (request.postDataJSON() as { action?: { type?: string } }).action?.type ===
        "updateIsolatedMargin"
      );
    } catch {
      return false;
    }
  });
  await page.getByTestId("margin-adjust-submit").click();

  const payload = (await marginRequest).postDataJSON() as {
    readonly action: {
      readonly type: string;
      readonly asset: number;
      readonly isBuy: boolean;
      readonly ntli: number;
    };
  };
  expect(payload.action).toMatchObject({
    type: "updateIsolatedMargin",
    asset: 4,
    isBuy: true,
    ntli: 100_000,
  });
  await expectSuccessToast(page);
  // 持仓读面走 allDexsClearinghouseState（SIG-65）：写成功后由 HL 推新的全 DEX 帧，这里代推。
  hlMockHandle.emitWs("allDexsClearinghouseState", {
    channel: "allDexsClearinghouseState",
    data: {
      user: privateKeyToAccount(E2E_DEV_PK).address.toLowerCase(),
      clearinghouseStates: [["", updatedInfo]],
    },
  });
  await expect(page.getByTestId("pos-margin")).toHaveText(/\$2\.10\s*\(Isolated\)/);

  await page.getByTestId("pos-margin-adjust").click();
  const marginMode = page.getByLabel("Margin mode");
  await marginMode.click();
  await page.getByTestId("margin-adjust-mode-remove").click();
  await expect(marginMode).toHaveText("Remove");
  // ETH mark=1571.9、仓位=0.01：2.1 − max(初始保证金, 10% 名义价值) = 0.5281。
  // https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining
  await expect(page.getByTestId("margin-adjust-max")).toHaveText("0.52 USDC");
});
