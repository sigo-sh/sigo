// Vault Deposit / Withdraw sheet（SIGLA-1051）：以 sheet 宿主视角断言校验、可存入门禁、反馈三态与会话失效。
//
// 真 `useVaultDetail` / `useVaultTransfer` 跑在 fake vaults runtime + TestAccountProvider 摆的会话与 signer 上
// （ADR-0323 §5）：上限量化 / 校验 / 可存入判定 / 锁定期全走真身；签名提交本身是 signer 的 `vaultTransfer` 替身
// （实签归 SIGLA-1058）。反馈走真身 `useSubmitFeedback` + `SubmitFeedbackNotice`，
// toast 通道（notify）与 持有者的收起回调（onClose）是替身。Perps 账户读（Available）与写后回读跑真 hook +
// fake perps runtime。
import { act, createElement, type ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type Root } from "test-renderer";
import { UserRejectedRequestError } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  AccountSummary,
  createTestPerpsRuntime,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress, formatDateTime, UserSignedWriteError } from "@sigla/shared-kernel";
import { setHideBalances } from "@sigla/trade-settings";
import { vaultsRuntimeSlot, type VaultDetail } from "@sigla/vaults";
import { createTestVaultsRuntime } from "@sigla/vaults/testing";

import { TransDefaultComponent } from "../../../../platform/i18n/transDefaultComponent";
import {
  amount,
  deferred,
  disabled,
  find,
  press,
  text,
  textContent,
  type,
} from "../../../../testing/sheetTestQueries";
import { VaultTransferSheet, type VaultTransferMode } from "./VaultTransferSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ADDRESS = asAddress("0x00000000000000000000000000000000000000aa");
const VAULT = "0x00000000000000000000000000000000000000bb";
const NOW = 1_770_000_000_000;

const mocks = vi.hoisted(() => ({
  address: undefined as string | undefined,
  /** master 钱包是否就绪（TestAccountProvider 的 custody：null = 无 master 签名器）。 */
  walletReady: true,
  detail: undefined as unknown,
  /** perps 摘要的 spot USDC 毛额（unified 口径 availableToTrade = 它 − 已用保证金 0）；undefined = 摘要未到。 */
  availableToTrade: undefined as string | undefined,
  now: 0,
  transfer: vi.fn(),
  notify: vi.fn(),
  onClose: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("../../../../platform/clock/useSecondClock", () => ({ useSecondClock: () => mocks.now }));
vi.mock("../../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "primary", mutedForeground: "#888" }),
}));
// 地址走可订阅的外部 store：React Compiler 会把 props 不变的子树记忆住，裸读 mutable 变量的替身换号后不重渲。
const addressListeners = new Set<() => void>();
function switchAddress(next: string | undefined) {
  mocks.address = next;
  for (const listener of addressListeners) listener();
}
vi.mock("../../../../platform/auth/AuthGate", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useAuthedAddress: () =>
      useSyncExternalStore(
        (listener) => {
          addressListeners.add(listener);
          return () => addressListeners.delete(listener);
        },
        () => mocks.address,
      ),
  };
});
vi.mock("../../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/patterns/callout/Callout")),
  ...(await vi.importActual("../../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../../../ui/patterns/state-panel/StatePanel")),
  Spinner: "Spinner",
  Button: ({ children, ...rest }: { children?: ReactNode }) =>
    createElement("Button", rest, children),
  Row: ({ label, value, ...rest }: { label: ReactNode; value: ReactNode; testID?: string }) =>
    createElement("Row", rest, label, ":", value),
  // 右附件（单位 + MAX）照真身渲染成子节点，MAX 才点得到。
  Field: ({ right, ...rest }: { right?: ReactNode }) => createElement("Field", rest, right),
  SheetHeader: ({ title, titleTestID }: { title: ReactNode; titleTestID?: string }) =>
    createElement("Text", { testID: titleTestID }, title),
}));

function vault(overrides: Partial<VaultDetail> = {}): VaultDetail {
  return {
    id: VAULT,
    name: "Alpha Vault",
    symbol: "AV",
    kind: "user",
    status: "open",
    leader: "0x0000000000000000000000000000000000000001",
    description: "",
    aprPct: "12.5",
    tvlUsd: "1000000",
    yourDepositUsd: "40",
    ageDays: 30,
    snapshot: {},
    portfolio: [],
    followerState: {
      user: ADDRESS,
      vaultEquityUsd: "50.129",
      pnlUsd: "10",
      allTimePnlUsd: "12",
      daysFollowing: 3,
      vaultEntryTime: 0,
      lockupUntil: 0,
    },
    followers: [],
    leaderFractionPct: "5",
    leaderCommissionPct: "10",
    maxDistributableUsd: "0",
    maxWithdrawableUsd: "0",
    allowDeposits: true,
    alwaysCloseOnWithdraw: false,
    relationship: "normal",
    parentVaultAddress: null,
    componentVaultAddresses: [],
    ...overrides,
  };
}

/** 写后回读 = `invalidateQueries({ queryKey: ["vaults"] })`（真 `useRefreshVaultReads`）。 */
let invalidateQueries: ReturnType<typeof vi.spyOn>;
/** perps 写后回读 = 摘要 feed 的单地址 `refresh`（真 `useRefreshPerpsAccount`）。 */
let refreshPerps: ReturnType<typeof vi.spyOn>;
let perps: TestPerpsRuntime;

function createPerpsRuntime(): TestPerpsRuntime {
  const runtime = createTestPerpsRuntime(
    mocks.availableToTrade === undefined
      ? {}
      : {
          accountSummary: new AccountSummary({
            address: ADDRESS,
            accountValue: mocks.availableToTrade,
            totalMarginUsed: "0",
            withdrawable: mocks.availableToTrade,
            positions: [],
            spotUsdcTotal: mocks.availableToTrade,
          }),
        },
  );
  refreshPerps = vi.spyOn(runtime.account.summary, "refresh");
  return runtime;
}

function Host({
  mode,
  queryClient,
}: {
  readonly mode: VaultTransferMode;
  readonly queryClient: QueryClient;
}) {
  const runtime = createTestVaultsRuntime({ details: [mocks.detail as VaultDetail] });
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(vaultsRuntimeSlot, runtime),
          bindRuntime(perpsRuntimeSlot, perps),
        ]}
      >
        <TestAccountProvider
          account={ADDRESS}
          custody={mocks.walletReady ? "local" : null}
          signer={createTestTradingSigner({
            accountAddress: ADDRESS,
            exchange: { vaultTransfer: mocks.transfer },
          })}
        >
          <I18nProvider i18n={i18n} defaultComponent={TransDefaultComponent}>
            <VaultTransferSheet
              vaultId={VAULT}
              mode={mode}
              address={ADDRESS}
              onClose={mocks.onClose}
            />
          </I18nProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

async function render(mode: VaultTransferMode): Promise<Root> {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");
  perps = createPerpsRuntime();
  const renderer = createRoot({ textComponentTypes: ["Text", "Button", "Row"] });
  await act(async () => renderer.render(<Host mode={mode} queryClient={queryClient} />));
  // 详情读是异步的；perps 摘要帧按 rAF 合帧落地：两拍真实时钟让它们落定。
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  return renderer;
}

/** signer 的 `vaultTransfer` 收 6 位整数 USD 单位。 */
function usdUnits(usd: string): number {
  return Number(new BigNumber(usd).shiftedBy(6).toFixed(0));
}

describe("Vault Deposit / Withdraw sheet（SIGLA-1051）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    i18n.load("en-US", {});
    i18n.activate("en-US");
    mocks.address = ADDRESS;
    mocks.walletReady = true;
    mocks.detail = vault();
    mocks.availableToTrade = "123.456";
    mocks.now = NOW;
    mocks.transfer.mockResolvedValue(undefined);
    setHideBalances(false);
  });

  it("Deposit：Available 取 perps availableToTrade 向下取到 0.01，带 Est. APR / 1 天 lockup / leader commission", async () => {
    const renderer = await render("deposit");

    expect(text(renderer, "vault-transfer-title")).toBe("Deposit");
    expect(text(renderer, "vault-transfer-issue")).toBe("Available");
    expect(text(renderer, "vault-transfer-available")).toBe("$123.45");
    expect(text(renderer, "vault-transfer-apr")).toContain("12.50%");
    expect(text(renderer, "vault-transfer-lockup")).toContain("1 day");
    expect(text(renderer, "vault-transfer-commission")).toContain("10.00%");
    expect(text(renderer, "vault-transfer-risk")).toContain(
      "you may lose some or all of your deposit",
    );
    expect(disabled(renderer, "vault-transfer-submit")).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("HLP（protocol vault）锁定期按官方文档为 4 天", async () => {
    // 详情 mapper 无 discovery 时按 relationship 推 kind：parent = protocol（HLP 形状）。
    mocks.detail = vault({ kind: "protocol", relationship: "parent" });
    const renderer = await render("deposit");

    expect(text(renderer, "vault-transfer-lockup")).toContain("4 days");
    await act(async () => renderer.unmount());
  });

  it.each([
    ["100000000", "4.99", "5"],
    ["100000001", "9.99", "10"],
  ])("day账户价值%s：Deposit低于最低额无写请求，等于放行", async (accountValue, below, minimum) => {
    mocks.detail = vault({
      portfolio: [
        {
          range: "day",
          accountValueHistory: [{ timestamp: 1, value: accountValue! }],
          pnlHistory: [],
          volumeUsd: "0",
        },
      ],
    });
    const renderer = await render("deposit");
    await type(renderer, "vault-transfer-amount", below!);
    expect(text(renderer, "vault-transfer-issue")).toBe(`Minimum deposit is ${minimum} USDC.`);
    expect(disabled(renderer, "vault-transfer-submit")).toBe(true);
    await press(renderer, "vault-transfer-submit");
    expect(mocks.transfer).not.toHaveBeenCalled();
    await type(renderer, "vault-transfer-amount", minimum!);
    expect(disabled(renderer, "vault-transfer-submit")).toBe(false);
    await press(renderer, "vault-transfer-submit");
    expect(mocks.transfer).toHaveBeenCalledWith({
      vaultAddress: VAULT,
      isDeposit: true,
      usd: usdUnits(minimum!),
    });
    await act(async () => renderer.unmount());
  });

  it("超额与非法金额给原因并置灰；超 2 位小数的键入整次否决；MAX 填回量化后的上限", async () => {
    const renderer = await render("deposit");

    await type(renderer, "vault-transfer-amount", "200");
    expect(text(renderer, "vault-transfer-issue")).toBe("Exceeds available balance");
    expect(disabled(renderer, "vault-transfer-submit")).toBe(true);

    await type(renderer, "vault-transfer-amount", "0");
    expect(text(renderer, "vault-transfer-issue")).toBe("Enter a valid amount");
    expect(disabled(renderer, "vault-transfer-submit")).toBe(true);

    await type(renderer, "vault-transfer-amount", "1.123");
    expect(amount(renderer, "vault-transfer-amount")).toBe("0");

    await press(renderer, "vault-transfer-max");
    expect(amount(renderer, "vault-transfer-amount")).toBe("123.45");
    expect(disabled(renderer, "vault-transfer-submit")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("vault 关闭存入（leader 关开关）→ 合法金额也不可提交（canDepositIntoVault 同 web）", async () => {
    mocks.detail = vault({ allowDeposits: false });
    const renderer = await render("deposit");

    await type(renderer, "vault-transfer-amount", "10");
    expect(disabled(renderer, "vault-transfer-submit")).toBe(true);
    await act(async () => renderer.unmount());
  });

  it.each(["deposit", "withdraw"] as const)(
    "%s：第三位小数整次拒收，保留两位合法值",
    async (mode) => {
      const renderer = await render(mode);
      await type(renderer, "vault-transfer-amount", "11.12");
      expect(amount(renderer, "vault-transfer-amount")).toBe("11.12");
      await type(renderer, "vault-transfer-amount", "11.123");
      expect(amount(renderer, "vault-transfer-amount")).toBe("11.12");
      expect(disabled(renderer, "vault-transfer-submit")).toBe(false);
      await act(async () => renderer.unmount());
    },
  );

  it("提交成功：调用 vaultTransfer，刷新 vault 读与 perps 账户读，关 sheet", async () => {
    const renderer = await render("deposit");
    await type(renderer, "vault-transfer-amount", "10.5");
    await press(renderer, "vault-transfer-submit");

    expect(mocks.transfer).toHaveBeenCalledWith({
      vaultAddress: VAULT,
      isDeposit: true,
      usd: usdUnits("10.5"),
    });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["vaults"] });
    expect(refreshPerps).toHaveBeenCalledWith(ADDRESS);
    expect(mocks.onClose).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith("Transfer submitted", "success");
    await act(async () => renderer.unmount());
  });

  it("pending 期间内联进行中、确认键锁住；失败 sheet 不关、输入不丢、内联错误", async () => {
    const pending = deferred<undefined>();
    // HL 业务拒绝（SDK API 错误带 `{ status: "err" }` 响应体）⇒ 确定未落地，给通用失败文案。
    mocks.transfer.mockReturnValueOnce(
      pending.promise.then(() =>
        Promise.reject(
          Object.assign(new Error("x"), { response: { status: "err", response: "x" } }),
        ),
      ),
    );
    const renderer = await render("deposit");
    await type(renderer, "vault-transfer-amount", "10");
    await press(renderer, "vault-transfer-submit");

    expect(text(renderer, "vault-transfer-feedback-pending")).toBe("Depositing…");
    expect(disabled(renderer, "vault-transfer-submit")).toBe(true);

    await act(async () => {
      pending.resolve(undefined);
      await Promise.resolve();
    });
    expect(text(renderer, "vault-transfer-feedback-failure")).toBe(
      "Vault transfer failed. Please try again.",
    );
    expect(amount(renderer, "vault-transfer-amount")).toBe("10");
    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(refreshPerps).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("结果未确认（超时 / 断线）：提示核对余额，确认键锁死，改金额也不能再发（SIGLA-1398 包 A）", async () => {
    mocks.transfer.mockRejectedValueOnce(
      new UserSignedWriteError("ambiguous", "fetch failed", {
        cause: new TypeError("fetch failed"),
      }),
    );
    const renderer = await render("deposit");
    await type(renderer, "vault-transfer-amount", "10");
    await press(renderer, "vault-transfer-submit");

    expect(text(renderer, "vault-transfer-feedback-failure")).toContain("Result not confirmed");
    expect(disabled(renderer, "vault-transfer-submit")).toBe(true);

    await type(renderer, "vault-transfer-amount", "11");
    expect(disabled(renderer, "vault-transfer-submit")).toBe(true);
    await press(renderer, "vault-transfer-submit");
    expect(mocks.transfer).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("钱包拒签给专门文案", async () => {
    mocks.transfer.mockRejectedValueOnce(new UserRejectedRequestError(new Error("denied")));
    const renderer = await render("deposit");
    await type(renderer, "vault-transfer-amount", "10");
    await press(renderer, "vault-transfer-submit");

    expect(text(renderer, "vault-transfer-feedback-failure")).toBe(
      "Signature request was rejected.",
    );
    await act(async () => renderer.unmount());
  });

  it("Withdraw：上限取本 vault 权威 equity，无 Est. APR，仍示 lockup 与 leader commission", async () => {
    const renderer = await render("withdraw");

    expect(text(renderer, "vault-transfer-title")).toBe("Withdraw");
    expect(text(renderer, "vault-transfer-issue")).toBe("Position");
    expect(text(renderer, "vault-transfer-available")).toBe("$50.13");
    expect(find(renderer, "vault-transfer-apr")).toHaveLength(0);
    expect(find(renderer, "vault-transfer-risk")).toHaveLength(0);
    expect(text(renderer, "vault-transfer-lockup")).toContain("1 day");

    await type(renderer, "vault-transfer-amount", "60");
    expect(text(renderer, "vault-transfer-issue")).toBe("Exceeds your vault balance");

    await press(renderer, "vault-transfer-max");
    expect(amount(renderer, "vault-transfer-amount")).toBe("50.12");
    await press(renderer, "vault-transfer-submit");
    expect(mocks.transfer).toHaveBeenCalledWith({
      vaultAddress: VAULT,
      isDeposit: false,
      usd: usdUnits("50.12"),
    });
    await act(async () => renderer.unmount());
  });

  it("Withdraw：锁定期内置灰并写明可解锁时间，锁定过期后恢复（SIGLA-1259）", async () => {
    mocks.detail = vault({
      followerState: {
        user: ADDRESS,
        vaultEquityUsd: "50.129",
        pnlUsd: "10",
        allTimePnlUsd: "12",
        daysFollowing: 3,
        vaultEntryTime: 0,
        lockupUntil: NOW + 3_600_000,
      },
    });
    const renderer = await render("withdraw");
    await type(renderer, "vault-transfer-amount", "1");

    expect(disabled(renderer, "vault-transfer-submit")).toBe(true);
    expect(text(renderer, "vault-transfer-lockup-warning")).toBe(
      `Withdrawals are disabled for a lockup period after each deposit. You can withdraw after ${formatDateTime(NOW + 3_600_000, "en-US")}.`,
    );
    await press(renderer, "vault-transfer-submit");
    expect(mocks.transfer).not.toHaveBeenCalled();

    mocks.now = NOW + 3_600_001;
    await type(renderer, "vault-transfer-amount", "2");
    expect(find(renderer, "vault-transfer-lockup-warning")).toHaveLength(0);
    expect(disabled(renderer, "vault-transfer-submit")).toBe(false);
    await press(renderer, "vault-transfer-submit");
    expect(mocks.transfer).toHaveBeenCalledWith({
      vaultAddress: VAULT,
      isDeposit: false,
      usd: usdUnits("2"),
    });
    await act(async () => renderer.unmount());
  });

  it("Withdraw：未存款（followerState null）不出锁定告警", async () => {
    mocks.detail = vault({ followerState: null });
    const renderer = await render("withdraw");
    await type(renderer, "vault-transfer-amount", "1");

    // 真 mapper 下 followerState null ⇒ 无持仓（可取 0），提交本就因超额置灰；这里只证不出锁定告警。
    expect(find(renderer, "vault-transfer-lockup-warning")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("Deposit 不受锁定期影响，即使 followerState 仍在锁定期内", async () => {
    mocks.detail = vault({
      followerState: {
        user: ADDRESS,
        vaultEquityUsd: "50.129",
        pnlUsd: "10",
        allTimePnlUsd: "12",
        daysFollowing: 3,
        vaultEntryTime: 0,
        lockupUntil: NOW + 3_600_000,
      },
    });
    const renderer = await render("deposit");
    await type(renderer, "vault-transfer-amount", "10");

    expect(find(renderer, "vault-transfer-lockup-warning")).toHaveLength(0);
    expect(disabled(renderer, "vault-transfer-submit")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("Hide balances 开时 Deposit/Withdraw 的 Available 行打码，MAX 仍填回真值（SIGLA-1281）", async () => {
    setHideBalances(true);
    const deposit = await render("deposit");
    expect(text(deposit, "vault-transfer-available")).toBe("••••••");
    await press(deposit, "vault-transfer-max");
    expect(amount(deposit, "vault-transfer-amount")).toBe("123.45");
    await act(async () => deposit.unmount());

    const withdraw = await render("withdraw");
    expect(text(withdraw, "vault-transfer-available")).toBe("••••••");
    await act(async () => withdraw.unmount());

    setHideBalances(false);
    const shown = await render("deposit");
    expect(text(shown, "vault-transfer-available")).toBe("$123.45");
    await act(async () => shown.unmount());
  });

  it("换号 / 登出即关 sheet，不用另一个账户签", async () => {
    const renderer = await render("deposit");
    expect(mocks.onClose).not.toHaveBeenCalled();

    await act(async () => switchAddress("0x00000000000000000000000000000000000000cc"));
    // 收起归持有者（按地址重挂 / 守卫）；body 只是不再出表单，也不自己请关。
    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(find(renderer, "vault-transfer-submit")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("master 钱包未就绪 → 只示准备中，不出表单", async () => {
    mocks.walletReady = false;
    const renderer = await render("deposit");

    expect(find(renderer, "vault-transfer-loading")).toHaveLength(1);
    expect(textContent(renderer.container)).toContain("Preparing wallet…");
    expect(find(renderer, "vault-transfer-submit")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});
