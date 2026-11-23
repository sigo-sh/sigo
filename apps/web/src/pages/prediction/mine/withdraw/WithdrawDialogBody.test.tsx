// @vitest-environment jsdom
/**
 * WithdrawDialogBody —— 提现弹窗内容壳契约。
 *
 * 只锁**一条回归 + 一条反向锁**（不追覆盖率）：
 *  ① `completed`（提现已完成）时**表单必须仍可用**——否则「Withdrawal sent 关不掉、无法再次
 *     发起提现」那个 bug 复发（记录持久化在 localStorage，连刷新都活着，唯一出路是那颗易漏的
 *     Dismiss）。completed 该降级为表单上方一条横幅，而不是替换整个表单。
 *  ② 真·在途（bridging，钱已出账在换币）时**表单必须被压过**——别把 ① 修过头，把「再提一笔」
 *     在钱还在路上时放出来。
 *
 * 真 hook 跑在假 prediction runtime 上（链上只读 / 桥 REST 替身，ADR-0323 §5）；
 * 相位由 tracker 里的在途记录 + 桥 `/status` 路由推出，本测只验壳对相位的**渲染分派**。
 */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { predictionRuntimeSlot, type WithdrawalRecord } from "@sigla/prediction";
import {
  createTestPredictionRuntime,
  readWithdrawalRecord,
  seedWithdrawalRecord,
  type TestPredictionJson,
} from "@sigla/prediction/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import { WithdrawDialogBody } from "./WithdrawDialogBody";

const OWNER = "0x7FEA6971Eb1663623690Edbb779a05DD9440d824" as Address;

vi.mock("@/account", () => ({
  usePolygonWalletClient: () => ({ getWalletClient: vi.fn(), getAccessToken: vi.fn() }),
}));

const COMPLETED_RECORD: WithdrawalRecord = {
  address: "0x0000000000000000000000000000000000000b71",
  chainId: "137",
  tokenAddress: "0x0000000000000000000000000000000000000a11",
  symbol: "USDC",
  recipient: OWNER,
  amountPusd: "2",
  txHash: "0x42fee19130de8553ba5084d275004273675fc12793308d3c6566ed27ceb24e27",
  confirmedAtMs: 1,
  startedAtMs: 1,
};

/** 桥 `/status/:address` 的线上形状：腿全终态 ⇒ completed；腿未全终态 ⇒ bridging。 */
const BRIDGE_COMPLETED = { transactions: [{ status: "COMPLETED", createdTimeMs: 1 }] };
const BRIDGE_IN_FLIGHT = { transactions: [{ status: "PROCESSING", createdTimeMs: 1 }] };

let restoreFetch: (() => void) | undefined;
let clearRecord: (() => void) | undefined;

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

afterEach(() => {
  cleanup();
  restoreFetch?.();
  clearRecord?.();
});

/**
 * 真 hook 跑在假 prediction runtime 上：五个候选账户都已部署且各有 100 pUSD（active = uups）（> 0 ⇒ 表单可达），
 * 桥 `/supported-assets` 空；`bridge` = 摆进 tracker 的在途记录对应的桥进度。
 */
function renderBody(bridge: TestPredictionJson) {
  const prediction = createTestPredictionRuntime({
    chainReader: {
      areDeployed: async (addresses) => addresses.map(() => true),
      readPusdBalances: async (addresses) => addresses.map(() => 100_000_000n),
    },
    routes: {
      "GET /supported-assets": { supportedAssets: [] },
      "GET /status/:address": bridge,
    },
  });
  restoreFetch = prediction.installFetch();
  clearRecord = seedWithdrawalRecord(OWNER, COMPLETED_RECORD);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(predictionRuntimeSlot, prediction.runtime)]}
      >
        {/* 真 `useMasterAddress` 读 `TestAccountProvider` 摆的会话（master = OWNER）。 */}
        <TestAccountProvider account={OWNER}>
          <I18nProvider i18n={i18n}>
            <WithdrawDialogBody />
          </I18nProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

describe("WithdrawDialogBody 相位渲染分派", () => {
  it("🔴 completed：表单仍可用（成功确认降为上方横幅，不替换表单）", async () => {
    renderBody(BRIDGE_COMPLETED);

    // 表单在场 = 能再发起一笔（回归的核心）。
    expect(await screen.findByTestId("prediction-withdraw-recipient")).toBeTruthy();
    expect(screen.getByTestId("prediction-withdraw-amount")).toBeTruthy();
    expect(screen.getByTestId("prediction-withdraw-submit")).toBeTruthy();
    // 成功横幅同时在场（用户看得到刚提的那笔）。
    expect(await screen.findByText(/Withdrawal sent/)).toBeTruthy();
  });

  it("🔴 反向锁 — bridging（钱在途）：表单被进度卡压过，不放出「再提一笔」", async () => {
    renderBody(BRIDGE_IN_FLIGHT);

    expect(await screen.findByTestId("prediction-withdraw-progress")).toBeTruthy();
    expect(screen.queryByTestId("prediction-withdraw-recipient")).toBeNull();
  });

  it("🔴 completed：关窗（卸载）即 dismiss——重新打开是干净表单，横幅不再残留", async () => {
    const { unmount } = renderBody(BRIDGE_COMPLETED);

    // 打开着**不清**——横幅要显示给刚提现的用户看。
    await screen.findByText(/Withdrawal sent/);
    expect(readWithdrawalRecord(OWNER)).toBeDefined();
    unmount();
    // 关窗即清（一次性确认，不跨会话留存）。
    await waitFor(() => expect(readWithdrawalRecord(OWNER)).toBeUndefined());
  });

  it("在途（bridging）：关窗**不清**——进度要跨关窗存活，用户走开再回来还看得见", async () => {
    const { unmount } = renderBody(BRIDGE_IN_FLIGHT);

    await screen.findByTestId("prediction-withdraw-progress");
    unmount();
    expect(readWithdrawalRecord(OWNER)).toBeDefined();
  });
});
